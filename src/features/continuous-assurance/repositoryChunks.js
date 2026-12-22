// Estimated response tokens, not provider billing. New calls and exports
// generally need a full relationship, while most prior rows need no edit.
function lineCost(line){
  if(line.startsWith('-'))return 10;
  if(!line.startsWith('+'))return 0;
  return 12+(/\w+\s*\(|<[A-Z]|\bexport\b|=>/.test(line)?34:0);
}
const characters=value=>JSON.stringify(value).length;
const sourceLines=file=>file.patch?file.patch.split('\n'):[];
export function expectedOutput(file){
  return 110+sourceLines(file).reduce((sum,line)=>sum+lineCost(line),0)+file.prior.length*12;
}
const boundary=/^… |^[+ -]\d*:\d*\s+(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:(?:function|class|def)\b|const \w+\s*=.*=>)/;
function cutPoint(lines){
  const mid=lines.length/2;
  let best=Math.floor(mid),distance=Infinity;
  for(let i=Math.ceil(mid/2);i<=Math.floor(1.5*mid);i++){
    if(boundary.test(lines[i])&&Math.abs(mid-i)<distance){best=i;distance=Math.abs(mid-i);}
  }
  return best;
}

// Each prior row has a single writer. Context from the other half can
// explain a call, but cannot authorize an edit to that half.
export function splitSection(file){
  const lines=sourceLines(file),prior=file.prior;
  const make=(patch,owned,side,context)=>{
    const ids=new Set(owned.map(r=>r[0]));
    return {...file,patch,prior:owned,section:(file.section||'')+side,context,
      ...(file.targetChanges?{targetChanges:file.targetChanges.filter(([id])=>ids.has(id))}:{})};
  };
  if(lines.length>=8 && (!file.targetChanges||prior.length<2) && (prior.length<2 || characters(prior)<20000)){
    const cut=cutPoint(lines);
    const parts=[lines.slice(0,cut).join('\n'),lines.slice(cut).join('\n')];
    const owned=[[],[]];
    for(const row of prior){
      const score=parts.map(text=>2*Number(text.includes(row[1]))+Number(text.includes(row[3])));
      const side=score[0]===score[1]?Number(owned[0].length>owned[1].length):Number(score[1]>score[0]);
      owned[side].push(row);
    }
    return [make(parts[0],owned[0],'L',lines.slice(cut,cut+3)),
      make(parts[1],owned[1],'R',lines.slice(cut-3,cut))];
  }
  if(prior.length<2 || (prior.length<8 && characters(file)<30000))return null;
  const mid=Math.ceil(prior.length/2);
  return [make(file.patch,prior.slice(0,mid),'L',file.context),
    {...make(file.patch,prior.slice(mid),'R',file.context),revisionsOnly:true}];
}

export function reviewSections(file){
  if(expectedOutput(file)<=2700 && characters(file)<=30000)return [file];
  const halves=splitSection(file);
  if(halves)return halves.flatMap(reviewSections);
  if(characters(file)>48000)throw Error('Source evidence exceeds a single review window for '+file.path);
  return [file];
}

function related(a,b){
  if(a.prior.some(row=>row[4]===b.path)||b.prior.some(row=>row[4]===a.path))return 3;
  if(a.targetChanges&&b.targetChanges&&a.prior.some(row=>b.prior.some(other=>row[4]===other[4])))return 2;
  if(a.path.split('/').slice(0,-1).join('/')===b.path.split('/').slice(0,-1).join('/'))return 1;
  if(/(^|\/)package\.json$/.test(a.path)&&a.patch.includes(b.path))return 3;
  return 0;
}

export function chunkPolicy(){
  let scale=1,tokensPerEdit=140;
  const predict=file=>Math.max(expectedOutput(file)*scale,Math.min(10,file.prior.length)*tokensPerEdit*0.25);
  let target=3000,concurrency=3,fast=0;
  return {
    get target(){return target;},
    get concurrency(){return concurrency;},
    observe({elapsed,output,timeout,truncated,estimate,relationships,measured}){
      if(estimate&&output&&measured){
        scale=0.7*scale+0.3*Math.max(0.8,Math.min(3,output/estimate));
        if(relationships)tokensPerEdit=0.7*tokensPerEdit+0.3*Math.min(500,output/relationships);
      }
      if(timeout||truncated||elapsed>60000||output>3900){
        target=Math.max(1400,Math.floor(target*((timeout||truncated) ? 0.5 : 0.75)));
        if(timeout||elapsed>90000)concurrency=Math.max(1,concurrency-1);
        fast=0;
      }else if(elapsed<30000 && output<target){
        target=Math.min(3600,target+200);
        if(++fast>=2){concurrency=Math.min(4,concurrency+1);fast=0;}
      }else fast=0;
    },
    take(queue){
      const batch=[queue.shift()];
      let cost=predict(batch[0]),size=characters(batch[0]);
      while(batch.length<10 && cost<target){
        let best=-1,score=0;
        for(let i=0;i<queue.length;i++){
          const file=queue[i];
          if(batch.some(other=>other.path===file.path)||cost+predict(file)>target||size+characters(file)>36000)continue;
          const rank=Math.max(...batch.map(other=>related(other,file)));
          if(rank>score){score=rank;best=i;}
        }
        if(best<0)break;
        const [next]=queue.splice(best,1);
        batch.push(next);cost+=predict(next);size+=characters(next);
      }
      return batch;
    }
  };
}
