import {adaptiveHazardCorrection} from './adaptiveHazardCorrection';
const entries=Array.from({length:4},(_,index)=>({source:{id:String(index)}}));
const decode=prompt=>JSON.parse(prompt.split('\n')[0]);
const truncated=()=>Object.assign(new Error('Synthetic output limit'),{name:'TruncatedResponseError'});
const setup=overrides=>({entries,makePrompt:batch=>JSON.stringify(batch.map(entry=>entry.source)),
 validate:(entry,value)=>value.valid?value:null,commit:jest.fn(async()=>{}),...overrides});

test('partial valid output is saved before retrying only invalid or missing identities',async()=>{
 const request=jest.fn(async prompt=>request.mock.calls.length===1?[{id:'0',valid:true},{id:'1',valid:false}]:decode(prompt).map(row=>({...row,valid:true})));
 const options=setup({request});await adaptiveHazardCorrection(options);
 expect(options.commit.mock.calls[0][0].map(item=>item.entry.source.id)).toEqual(['0']);
 expect(request.mock.calls.slice(1).flatMap(([prompt])=>decode(prompt).map(row=>row.id))).not.toContain('0');
 expect(options.commit.mock.calls.flatMap(([batch])=>batch.map(item=>item.entry.source.id)).sort()).toEqual(['0','1','2','3']);
});

test('malformed multi-row output splits, singleton retries once, and no incomplete data is saved',async()=>{
 const request=jest.fn(async()=>'{broken');const options=setup({request});
 await expect(adaptiveHazardCorrection(options)).rejects.toMatchObject({code:'HAZARD_CORRECTION_INCOMPLETE'});
 expect(request).toHaveBeenCalledTimes(11); // binary split tree plus one retry per leaf
 expect(options.commit).not.toHaveBeenCalled();
});

test('singleton truncation retries concise complete output without raising provider allowance',async()=>{
 const request=jest.fn(async prompt=>{if(request.mock.calls.length===1)throw truncated();return decode(prompt).map(row=>({...row,valid:true}));});
 const options=setup({entries:entries.slice(0,1),request});await adaptiveHazardCorrection(options);
 expect(request).toHaveBeenCalledTimes(2);
 expect(request.mock.calls[1][0]).toContain('Return complete concise JSON');
 expect(request.mock.calls[1][1].maxTokens).toBe(24000);
 expect(options.commit).toHaveBeenCalledTimes(1);
});

test.each(['AbortError','AuthenticationError','NetworkError'])('does not split or mask %s',async name=>{
 const error=Object.assign(new Error('Synthetic terminal failure'),{name});
 const options=setup({request:jest.fn(async()=>{throw error;})});
 await expect(adaptiveHazardCorrection(options)).rejects.toBe(error);
 expect(options.request).toHaveBeenCalledTimes(1);expect(options.commit).not.toHaveBeenCalled();
});

test('cancellation after a saved child stops remaining requests',async()=>{
 const controller=new AbortController();
 const request=jest.fn(async prompt=>{const rows=decode(prompt);if(rows.length>2)throw truncated();return rows.map(row=>({...row,valid:true}));});
 const options=setup({signal:controller.signal,request,commit:jest.fn(async()=>controller.abort())});
 await expect(adaptiveHazardCorrection(options)).rejects.toMatchObject({name:'AbortError'});
 expect(request).toHaveBeenCalledTimes(2);expect(options.commit).toHaveBeenCalledTimes(1);
});

test('storage failure cannot be mistaken for malformed provider output',async()=>{
 const error=new SyntaxError('Synthetic storage failure');
 const options=setup({request:jest.fn(async prompt=>decode(prompt).map(row=>({...row,valid:true}))),commit:async()=>{throw error;}});
 await expect(adaptiveHazardCorrection(options)).rejects.toBe(error);
 expect(options.request).toHaveBeenCalledTimes(1);
});

test('settings changes stop before requests and unknown IDs never get saved',async()=>{
 const error=Object.assign(new Error('Settings changed'),{code:'HAZARD_SETTINGS_CHANGED'});
 const request=jest.fn();await expect(adaptiveHazardCorrection(setup({request,checkSettings:()=>{throw error;}}))).rejects.toBe(error);
 expect(request).not.toHaveBeenCalled();
 const options=setup({entries:entries.slice(0,1),request:async()=>[{id:'other',valid:true}]});
 await expect(adaptiveHazardCorrection(options)).rejects.toMatchObject({code:'HAZARD_CORRECTION_INCOMPLETE'});
 expect(options.commit).not.toHaveBeenCalled();
});
