// Finish each dependency frontier before revisiting its callers. A first review
// of newly discovered work is progress, not evidence of a non-converging cycle.
export class DependencyReviewScheduler {
  constructor(dependencies,reviewed=[]) {
    this.dependencies=new Map([...dependencies].map(([path,targets])=>[path,new Set(targets)]));
    this.seen=new Set(reviewed);
    this.attempts=new Map();
  }
  next(pending) {
    const fresh=pending.filter(path=>!this.seen.has(path));
    const candidates=new Set(fresh.length?fresh:pending);
    // Follow the first unfinished dependency until reaching a leaf or cycle.
    // Removing visited nodes also bounds the walk on very deep call graphs.
    let path=candidates.values().next().value;
    while(candidates.delete(path)){
      let next;
      for(const target of this.dependencies.get(path)||[]){
        if(candidates.has(target)){next=target;break;}
      }
      if(next===undefined)break;
      path=next;
    }
    return path;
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
    this.dependencies.get(caller).add(dependency);
  }
}
