import { runProjectDocuments, runIndependent } from './generationWork';
import { consolidateRequirements, separateDraftEvidence, pendingEvidenceRows, reviewContext, verificationRows } from './engineeringReview';

test('independent documents overlap while the final draft waits for every parent', async () => {
  const members = ['a','b','c','d'].map(id => ({id, dependsOn: []}));
  const review = { id: 'review', dependsOn: members.map(m => m.id) };
  let active = 0, peak = 0;
  const completed = [];
  await runProjectDocuments([review,...members], async ({id}) => {
    if (id === 'review') expect(completed).toEqual(['a','b','c','d']);
    peak = Math.max(peak, ++active);
    expect(active).toBeLessThanOrEqual(3);
    await Promise.resolve();
    completed.push(id);
    active--;
  });
  expect(peak).toBe(3);
  await expect(runProjectDocuments([review], jest.fn())).rejects.toThrow('dependency');
});

test('a failed request drains siblings before pausing and never dispatches the next group', async () => {
  const events = [];
  await expect(runIndependent([1,2,3,4], 3, async i => {
    if (i === 2) throw Error('interrupted');
    await Promise.resolve();
    events.push(i);
    return i;
  }, i => events.push('save' + i))).rejects.toThrow('interrupted');
  expect(events).toEqual([1,3,'save1','save3']);
});

test('a dependent and a queued independent document start while a slow sibling runs', async () => {
  const events = [];
  let releaseSlow, checkStarted;
  const slow = new Promise(resolve => { releaseSlow = resolve; });
  const started = new Promise(resolve => { checkStarted = resolve; });
  const members = [
    { id: 'slow', dependsOn: [] }, { id: 'parent', dependsOn: [] }, { id: 'quick', dependsOn: [] },
    { id: 'child', dependsOn: ['parent'] }, { id: 'later', dependsOn: [] },
  ];
  const result = runProjectDocuments(members, async ({ id }) => {
    events.push(id);
    if (id === 'slow') await slow;
    if (id === 'later') checkStarted([...events]);
  });
  await expect(started).resolves.toEqual(['slow', 'parent', 'quick', 'child', 'later']);
  releaseSlow();
  await result;
});

test('a cyclic plan fails before any draft can start', async () => {
  const generate = jest.fn();
  await expect(runProjectDocuments([
    { id: 'independent', dependsOn: [] }, { id: 'a', dependsOn: ['b'] }, { id: 'b', dependsOn: ['a'] },
  ], generate)).rejects.toThrow('dependency');
  expect(generate).not.toHaveBeenCalled();
});

test('independent checkpoints are serialized and pause keeps completed work', async () => {
  const controller = new AbortController();
  const saved = [], dispatched = [];
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  const result = runIndependent([1, 2, 3], 2, async item => {
    dispatched.push(item);
    if (item === 1) await waiting;
    return item;
  }, async item => {
    saved.push(item);
    if (item === 2) { controller.abort(); release(); }
  }, controller.signal);
  await expect(result).rejects.toMatchObject({ name: 'AbortError' });
  expect(dispatched).toEqual([1, 2]);
  expect(saved).toEqual([2, 1]);
});

test('the existing verification section preserves requirement citations and identifies missing checks', () => {
  const source = { id: 'diagram:a' };
  const requirement = { kind: 'requirement', title: 'Reject expired commands', sourceIds: [source.id], sourceEvidence: [source] };
  const rows = verificationRows('spec', { s2: [
    { ...requirement, id: 'a', verification: 'Submit an expired command. Pass if the receiver rejects the command.' },
    { ...requirement, id: 'b', verification: 'TBD expiration threshold.' },
    { ...requirement, id: 'c' },
  ] });
  expect(rows.map(row => row.kind)).toEqual(['narrative', 'gap', 'gap']);
  expect(rows[0]).toMatchObject({ parentId: 'spec:s6', verifies: 'a', sourceEvidence: [source], sourceIds: [source.id] });
  expect(rows[0].attributes['Verification planning']).toContain('1 of 3');
});

test('the final review compares whole draft statements without treating them as sources', () => {
  const context = reviewContext({s2: [{kind:'requirement', text:'a'.repeat(200)}, {kind:'gap', text:'Missing threshold'}]}, 100);
  expect(context.omitted).toBe(1);
  expect(context.statements).toEqual([{kind:'gap', text:'Missing threshold'}]);
});

test('source review isolates gaps before synthesis but preserves every source for inspection', () => {
  const supported = {id:'s',templateId:'software-spec',kind:'requirement',text:'The receiver shall reject invalid data.'};
  const gap = {id:'g',kind:'gap',title:'Timing unknown'};
  const original = {entries:[supported,gap]};
  const { inputs, pending } = separateDraftEvidence(original,'software-spec');
  expect(inputs.entries).toEqual([supported]);
  expect(pendingEvidenceRows('spec',pending)[0]).toMatchObject({kind:'gap', sourceIds:['g']});
  expect(original.entries).toHaveLength(2);
  expect(separateDraftEvidence({entries:[gap]},'software-spec').inputs.entries).toEqual([gap]);
});

test('duplicate scoped obligations merge citations without merging timing variants or manual rows', () => {
  const make = (id,text) => ({id, kind:'requirement', text, sourceIds:[id],sourceEvidence:[{id}]});
  const first = make('1','When the link is active, the Collector CSCI shall record the status.');
  const second = make('2','When link is active, Collector shall record the status.');
  first.verification = 'Trigger: an active link. Pass condition: the log contains the new status.';
  second.verification = 'When the link is active, submit an update. Expected result: the log records the updated status.';
  const timed = make('3','When link is active, Collector shall record the status within 5 ms.');
  const result = consolidateRequirements({s1:[first],s2:[second,timed],s3:[{...second,manual:true}]},
    {csciScope:{csciKeys:[JSON.stringify(['Group','Collector'])]}});
  expect(result.s1).toHaveLength(0);
  expect(result.s2[0].sourceIds).toEqual(['2','1']);
  expect(result.s2[1]).toEqual(timed);
  const checks = verificationRows('spec', result).filter(row => row.verifies === '2' && row.kind === 'narrative');
  expect(checks.map(row => row.text)).toEqual([second.verification, first.verification]);
  expect(result.s3).toHaveLength(1);
  expect(second.sourceIds).toEqual(['2']);
});

test('an incomplete criterion or characterization does not imply a completed verification plan', () => {
  const requirement = {kind:'requirement', title:'Sample expiry', sourceIds:['sample']};
  const rows = verificationRows('spec', {s2:[
    {...requirement, id:'1', verification:'Characterization only — Record sample age at rejection.'},
    {...requirement, id:'2', verification:'TBD expiry limit'},
    {...requirement, id:'3'},
  ]});
  expect(rows.every(row => row.kind === 'gap' && !row.text.includes('TBD'))).toBe(true);
  expect(rows[0].text).toContain('Record sample age');
  expect(rows[1].text).toContain('expiry limit');
  expect(rows[2].text).toContain('do not establish a complete pass criterion');
  expect(rows.map(row => row.text).join(' ')).not.toMatch(/recommend|propose|define a method/i);
  expect(rows[2].attributes['Verification planning']).toContain('0 of 3');
});

test('system-level paraphrases share a row only with the same parent, actor and conditions', () => {
  const make = (id, text, parent = 'p') => ({id, kind:'requirement', text, sourceIds:[parent],
    sourceEvidence:[{id:parent,kind:'requirement',templateId:'software-spec'}], verification:id});
  const first = make('a','The Relay CSCI of Monitor shall read status through the interface to the external clock facility.');
  const second = make('b','The Relay CSCI shall read status through the clock facility outside the Monitor product boundary.');
  const other = make('c',second.text.replace('Relay','Recorder'));
  const timed = make('d',second.text.replace('boundary.', 'boundary within 5 ms.'));
  const result = consolidateRequirements({s1:[first],s4:[second,other,timed]}, {templateId:'system-spec',system:'Monitor'});
  expect(result.s1[0].additionalChecks).toEqual(['b']);
  expect(result.s4).toEqual([other,timed]);
  expect(consolidateRequirements({s1:[first],s4:[make('b',second.text,'q')]}, {templateId:'system-spec',system:'Monitor'}).s4).toHaveLength(1);
});

test.each(['Test','Inspect the output.','Pass condition: all tests pass.', 'Trigger: boot. Pass condition: TBD',
  'Trigger: start. Observable result: log entry.','Trigger: stop. Pass condition: as expected.'])('a method or incomplete check is excluded from coverage (%s)', verification => {
  const [row] = verificationRows('test',{s2:[{kind:'requirement',id:'1',sourceIds:['a'],title:'Input',verification}]});
  expect(row.kind).toBe('gap');
  expect(row.attributes['Verification planning']).toContain('0 of 1');
});
