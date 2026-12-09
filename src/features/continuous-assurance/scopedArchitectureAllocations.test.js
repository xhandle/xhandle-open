import {rememberExplicitAllocations,preserveExplicitAllocations} from './scopedArchitectureAllocations';
const architecture={subsystem:'Service',csci:'Delivery',csc:'Routing',csu:'Dispatch'};
test('preserves only explicit, unambiguous ownership for the exact endpoint',()=>{
 const map=new Map();
 rememberExplicitAllocations(map,{from:'dispatch',fromFile:'src/a.js',fromArchitecture:architecture});
 rememberExplicitAllocations(map,{from:'dispatch',fromFile:'src/b.js',architecture});
 const rows=preserveExplicitAllocations([{from:'dispatch',fromFile:'src/a.js'},{from:'dispatch',fromFile:'src/b.js'}],[...map]);
 expect(rows[0].fromArchitecture).toEqual(architecture);expect(rows[1].fromArchitecture).toBeUndefined();
 rememberExplicitAllocations(map,{from:'dispatch',fromFile:'src/a.js',fromArchitecture:{...architecture,csc:'Other'}});
 expect(preserveExplicitAllocations(rows.map(({fromArchitecture,...row})=>row),[...map])[0].fromArchitecture).toBeUndefined();
});
