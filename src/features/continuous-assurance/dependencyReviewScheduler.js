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
    const candidates=new Set(fresh.length?fresh:pending),visiting=new Set(),visited=new Set();
    const visit=path=>{
      if(visited.has(path)||visiting.has(path))return null;
      visiting.add(path);
      for(const target of this.dependencies.get(path)||[]){
        if(!candidates.has(target))continue;
        const ready=visit(target);
        if(ready)return ready;
      }
      visiting.delete(path);visited.add(path);
      return path;
    };
    for(const path of candidates){const ready=visit(path);if(ready)return ready;}
    return pending[0];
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
