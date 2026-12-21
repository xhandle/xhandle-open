// Sublinear TF, smoothed IDF and unit length vectors. Descriptions, not their
// frequencies in the findings table, form the document corpus.
function vectors(texts,characters) {
  const df=new Map();
  const docs=texts.map(text=>{
    const counts=new Map();
    const add=k=>counts.set(k,(counts.get(k)||0)+1);
    if(characters){
      for(const word of text.split(' ')){
        const padded=' '+word+' ';
        for(let n=3;n<=5;n++){
          for(let i=0;i+n<=padded.length;i++)add(padded.slice(i,i+n));
          if(n>=padded.length)break;
        }
      }
    }else{
      const words=text.split(' ').filter(x=>x.length>1);
      words.forEach((word,i)=>{add(word);if(i)add(words[i-1]+' '+word);});
    }
    for(const k of counts.keys())df.set(k,(df.get(k)||0)+1);
    return counts;
  });
  const postings=new Map();
  docs.forEach((doc,i)=>{
    let sum=0;
    for(const [k,n] of doc){
      const w=(1+Math.log(n))*(1+Math.log((docs.length+1)/(df.get(k)+1)));
      doc.set(k,w);sum+=w*w;
    }
    for(const [k,w] of doc){
      if(!postings.has(k))postings.set(k,[]);
      postings.get(k).push([i,w/Math.sqrt(sum)]);
    }
  });
  return postings;
}

// Nearest-neighbor chain for complete linkage. A high A-B and B-C score
// cannot pull C into a group with A unless A-C also meets the threshold.
export function completeLink(matrix,n,threshold){
  const active=new Set(Array.from({length:n},(_,i)=>i));
  const members=Array.from(active,i=>[i]),chain=[],result=[];
  while(active.size){
    if(!chain.length)chain.push(active.values().next().value);
    const a=chain[chain.length-1],prev=chain[chain.length-2];
    let best=prev,score=prev===undefined?-1:matrix[a*n+prev];
    for(const j of active)if(j!==a && matrix[a*n+j]>score){score=matrix[a*n+j];best=j;}
    if(score<threshold){
      result.push(members[a]);active.delete(a);chain.pop();
    }else if(best===prev){
      chain.length-=2;
      active.delete(prev);members[a].push(...members[prev]);
      for(const j of active)matrix[j*n+a]=matrix[a*n+j]=Math.min(matrix[a*n+j],matrix[prev*n+j]);
    }else chain.push(best);
  }
  return result;
}

export async function groupHazards(terms,embed,progress){
  const groups=[],ids=[];
  terms.forEach(({key},i)=>/^[#!]/.test(key)?groups.push([i]):ids.push(i));
  // Bound the quadratic workspace to 64 MiB. Keep all references on fallback.
  if(ids.length>4096 || ids.some(i=>terms[i].key.length>2048) || ids.length<2){
    return {groups:groups.concat(ids.map(i=>[i])),method:'Exact wording'};
  }
  const texts=ids.map(i=>terms[i].key);
  const n=texts.length,matrix=new Float32Array(n*n);
  for(const [characters,weight] of [[false,.55],[true,.45]]){
    for(const list of vectors(texts,characters).values()){
      for(let a=1;a<list.length;a++){
        const [i,w]=list[a];
        for(let b=0;b<a;b++)matrix[i*n+list[b][0]]+=weight*w*list[b][1];
      }
    }
  }
  let embeddings,warning;
  try{embeddings=await embed(texts,progress);}catch(error){warning=String(error.message||'Model unavailable').slice(0,180);}
  for(let i=0;i<n;i++){
    for(let j=0;j<i;j++){
      const lex=matrix[i*n+j];
      let value=lex;
      if(embeddings){
        let dot=0;
        const a=embeddings[i],b=embeddings[j];
        for(let k=0;k<a.length;k++)dot+=a[k]*b[k];
        value=Math.max(lex,.8*dot+.2*lex);
      }
      matrix[i*n+j]=matrix[j*n+i]=value;
    }
  }
  for(const cluster of completeLink(matrix,n,embeddings?.length ? .76 : .60)){
    groups.push(cluster.map(i=>ids[i]));
  }
  return {groups,warning,method:embeddings?'MiniLM + TF-IDF':'TF-IDF only · local model unavailable'};
}
