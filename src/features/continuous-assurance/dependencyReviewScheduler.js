// Finish each dependency frontier before revisiting its callers. A first review
// of newly discovered work is progress, not evidence of a non-converging cycle.
export class DependencyReviewScheduler {
  constructor(dependencies,reviewed=[]) {
    this.dependencies=new Map([...dependencies].map(([path,targets])=>[path,new Set(targets)]));
    this.seen=new Set(reviewed);
    this.attempts=new Map();
  }
  // Plan once over the complete graph, including unchanged intermediaries.
  // Postorder folds shared descendants into a single review. Back edges are
  // revisited only when a published change actually invalidates a caller.
  plan(paths){
    const rank=new Map(),visited=new Set();
    for(const start of paths){
      if(visited.has(start))continue;
      const stack=[start];
      while(stack.length){
        const node=stack.pop();
        if(typeof node==='object'){rank.set(node.path,rank.size);continue;}
        if(visited.has(node))continue;
        visited.add(node);
        stack.push({path:node});
        const targets=this.dependencies.get(node);
        if(targets)for(const target of [...targets].reverse())if(!visited.has(target))stack.push(target);
      }
    }
    this.rank=rank;
  }
  next(pending){
    if(!this.rank || pending.some(path=>!this.rank.has(path)))this.plan(pending);
    // Let independent first-time work progress before retrying a cycle.
    // Keep any invalidated dependency of that work ahead of its callers.
    let candidates=pending;
    if(this.attempts.size){
      const needed=new Set(pending.filter(path=>!this.seen.has(path)));
      if(needed.size){
        for(const path of needed)for(const target of this.dependencies.get(path)||[])needed.add(target);
        candidates=pending.filter(path=>needed.has(path));
      }
    }
    let first;
    for(const path of candidates){
      if(first===undefined || this.rank.get(path)<this.rank.get(first))first=path;
    }
    return first;
  }
  begin(path) {
    if(!this.seen.has(path))return;
    const attempts=(this.attempts.get(path)||0)+1;
    this.attempts.set(path,attempts);
    if(attempts>3)throw Object.assign(new Error('Dependency review did not converge after all newly discovered files were reviewed. The baseline has not advanced; review the affected cycle manually.'),{code:'ARCHITECTURE_DEPENDENCY_REVIEW_UNSTABLE',sourcePath:path});
  }
  completed(path) {
    if(!this.seen.has(path)){
      this.seen.add(path);
      this.attempts.clear();
    }
  }
  invalidatedBy(caller,dependency) {
    if(!this.dependencies.has(caller))this.dependencies.set(caller,new Set());
    const targets=this.dependencies.get(caller);
    if(!targets.has(dependency)){
      targets.add(dependency);
      this.rank=null;
    }
  }
}
