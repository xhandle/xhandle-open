import parse from 'postcss/lib/parse';

// This is an architecture scope decision, not a claim that a visual change is
// free of usability/accessibility regressions. Resource and runtime-config
// changes remain outside this deliberately bounded presentation subset.
const property=/^(?:display|position|inset(?:-.+)?|top|right|bottom|left|z-index|float|clear|isolation|box-sizing|(?:min-|max-)?(?:width|height|inline-size|block-size)|margin(?:-.+)?|padding(?:-.+)?|border(?:-.+)?|outline(?:-.+)?|background(?:-.+)?|color|opacity|box-shadow|overflow(?:-.+)?|overscroll-behavior(?:-.+)?|scroll(?:-.+)?|flex(?:-.+)?|grid(?:-.+)?|gap|row-gap|column-gap|columns|column(?:-.+)?|align(?:-.+)?|justify(?:-.+)?|place(?:-.+)?|order|font(?:-.+)?|line-height|letter-spacing|word-spacing|white-space|word-break|overflow-wrap|text(?:-.+)?|vertical-align|list-style(?:-.+)?|table-layout|border-collapse|border-spacing|caption-side|empty-cells|cursor|pointer-events|user-select|resize|appearance|visibility|object-fit|object-position|aspect-ratio|transform(?:-.+)?|translate|rotate|scale|transition(?:-.+)?|animation(?:-.+)?|contain|content-visibility|will-change|filter|backdrop-filter|clip-path|fill|stroke(?:-.+)?)$/i;
const groups=new Set(['media','supports','container','layer','keyframes','-webkit-keyframes']);
export function cssPresentationImpact({change,before,after,referenced}) {
 const review=reason=>({safe:false,reason});
 if(referenced)return review('Saved architecture relationships reference this stylesheet.');
 if(!['added','modified'].includes(change.kind))return review('Stylesheet renames require dependency review.');
 if(change.afterMode!=='100644'||change.afterEntryKind!=='file'||(before!==null&&(change.beforeMode!=='100644'||change.beforeEntryKind!=='file')))
  return review('Stylesheet entry type or permissions require review.');
 let declarations=0,rules=0;
 try{
  for(const content of [before,after].filter(value=>value!==null)){
   const root=parse(content,{map:false});
   let reason='';
   root.walk(node=>{
    if(node.type==='comment')return;
    const text=node.type==='decl'?node.value:node.type==='rule'?node.selector:node.params || '';
    // Escapes and comments can conceal resource functions or preprocessor syntax.
    if(/\\|\/\*|\$|#\{|(?:url|image-set|expression)\s*\(|(?:javascript|vbscript)\s*:/i.test(text))reason='Resource loading or nonstandard stylesheet syntax requires review.';
    if(node.type==='decl'){
     declarations++;
     const prop=node.prop.replace(/^-(?:webkit|moz|ms|o)-/,'');
     if(!property.test(prop))reason='Custom properties or unsupported stylesheet declarations require review.';
     if(!['rule','atrule'].includes(node.parent?.type))reason='Stylesheet declarations must be inside a rule.';
    }else if(node.type==='rule'){
     rules++;
     if(!node.nodes || /[;{}]/.test(node.selector))reason='Unsupported stylesheet rule syntax requires review.';
    }else if(node.type==='atrule'){
     if(!groups.has(node.name.toLowerCase()) || !node.nodes)reason='Stylesheet imports or unsupported at-rules require dependency review.';
    }else reason='Unsupported stylesheet syntax requires review.';
   });
   if(reason)return review(reason);
  }
 }catch(error){return review(error.name==='CssSyntaxError' ? `Stylesheet syntax error at line ${error.line || '?'}, column ${error.column || '?'}: ${error.reason || 'invalid syntax'}.` : `Stylesheet parser failed (${error.name || 'Error'}): ${String(error.message || 'unknown failure').slice(0,200)}.`);}
 return {safe:true,rules,declarations,reason:'Complete pinned stylesheet revisions contain only presentation rules, with no saved architecture references, resource loading, or runtime configuration. Functional relationships are unchanged; visual behavior is outside this architecture assessment.'};
}
