import {DependencyReviewScheduler} from './dependencyReviewScheduler';

test('orders a transitive dependency chain before its callers',()=>{
 const scheduler=new DependencyReviewScheduler(new Map([['client',new Set(['adapter'])],['adapter',new Set(['service'])]]));
 expect(scheduler.next(['client','adapter','service'])).toBe('service');
 scheduler.completed('service');
 expect(scheduler.next(['client','adapter'])).toBe('adapter');
});

test('defers repeated callers while newly discovered dependencies remain',()=>{
 const scheduler=new DependencyReviewScheduler(new Map(),['caller']);
 for(let i=0;i<6;i++){
  scheduler.invalidatedBy('caller','dependency-'+i);
  expect(scheduler.next(['caller','dependency-'+i])).toBe('dependency-'+i);
  scheduler.begin('dependency-'+i);scheduler.completed('dependency-'+i);
  expect(()=>scheduler.begin('caller')).not.toThrow();scheduler.completed('caller');
 }
});

test('bounds repeated reviews when no new dependency work is completed',()=>{
 const scheduler=new DependencyReviewScheduler(new Map(),['a','b']);
 scheduler.invalidatedBy('a','b');scheduler.invalidatedBy('b','a');
 for(let i=0;i<3;i++){scheduler.begin('a');scheduler.completed('a');scheduler.begin('b');scheduler.completed('b');}
 expect(()=>scheduler.begin('a')).toThrow('did not converge');
});

test('deep dependencies ending in a cycle do not overflow the renderer stack',()=>{
 const paths=Array.from({length:12000},(_,i)=>'file-'+i);
 const scheduler=new DependencyReviewScheduler(new Map(paths.map((path,i)=>[path,new Set([paths[i+1] || paths[0]])])));
 expect(scheduler.next(paths)).toBe(paths.at(-1));
});
