const canonical=value=>JSON.stringify(value,(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Bounded token comparison highlights separate edits; long inputs use a linear fallback.
export function highlightChange(before,after){
 const tokens=text=>String(text).match(/\s+|[\p{L}\p{N}_]+|[^\s]/gu)||[];
 const left=tokens(before),right=tokens(after);
 if(left.length*right.length<=160000){
  const width=right.length+1,dp=new Uint16Array((left.length+1)*width);
  for(let i=left.length-1;i>=0;i--)for(let j=right.length-1;j>=0;j--)dp[i*width+j]=left[i]===right[j]?1+dp[(i+1)*width+j+1]:Math.max(dp[(i+1)*width+j],dp[i*width+j+1]);
  let i=0,j=0,a='',b='';while(i<left.length||j<right.length){if(i<left.length&&j<right.length&&left[i]===right[j]){a+=escape(left[i]);b+=escape(right[j]);i++;j++;}else if(j<right.length&&(i===left.length||dp[i*width+j+1]>=dp[(i+1)*width+j]))b+='<ins>'+escape(right[j++])+'</ins>';else a+='<del>'+escape(left[i++])+'</del>';}
  return {before:a.replaceAll('</del><del>',''),after:b.replaceAll('</ins><ins>','')};
 }
 const a=Array.from(before),b=Array.from(after);let start=0,end=0;
 while(start<a.length&&start<b.length&&a[start]===b[start])start++;
 while(end<a.length-start&&end<b.length-start&&a[a.length-1-end]===b[b.length-1-end])end++;
 const format=(text,tag)=>escape(text.slice(0,start).join(''))+(text.length-start-end?`<${tag}>${escape(text.slice(start,text.length-end).join(''))}</${tag}>`:'')+escape(end?text.slice(-end).join(''):'');
 return {before:format(a,'del'),after:format(b,'ins')};
}
export function publicationMessageChanges(changes){
 const groups={Added:[],Changed:[],Removed:[]};
 for(const command of changes){
  const old=new Map((command.before?.messages||[]).map(m=>[m.id,m])),next=new Map((command.after?.messages||[]).map(m=>[m.id,m]));
  for(const m of next.values()){
   const prior=old.get(m.id),row={command:command.name,before:prior?.text||'',after:m.text||''};
   if(!prior)groups.Added.push(row);else if(canonical(prior)!==canonical(m))groups.Changed.push({...row,settingsOnly:prior.text===m.text,details:fieldChanges(prior,m,['id','text'])});
  }
  for(const m of old.values())if(!next.has(m.id))groups.Removed.push({command:command.name,before:m.text||''});
 }
 return groups;
}
function flatten(value,path='',out={}){
 if(value&&typeof value==='object'){if(!Object.keys(value).length)out[path]='Empty';for(const [key,item]of Object.entries(value))flatten(item,path?path+' / '+key:key,out);}else out[path]=value==null?'Not set':typeof value==='boolean'?(value?'Yes':'No'):String(value);
 return out;
}
function fieldChanges(before,after,omit=[]){
 const project=value=>Object.fromEntries(Object.entries(value||{}).filter(([key])=>!omit.includes(key)));
 const a=flatten(project(before)),b=flatten(project(after));
 const rows=[...new Set([...Object.keys(a),...Object.keys(b)])].filter(k=>a[k]!==b[k]);
 const label=key=>key.replace(/([a-z])([A-Z])/g,'$1 $2').replaceAll('_',' ');
 return rows.length?`<details class="publication-setting-changes"><summary>View setting changes (${rows.length})</summary><table><thead><tr><th>Setting</th><th>Before</th><th>After</th></tr></thead><tbody>${rows.map(k=>`<tr><th>${escape(label(k))}</th><td>${escape(a[k]??'Not set')}</td><td>${escape(b[k]??'Not set')}</td></tr>`).join('')}</tbody></table></details>`:'';
}
export function renderPublicationPreview(changes){
 const groups=publicationMessageChanges(changes);
 let html=Object.entries(groups).filter(([,rows])=>rows.length).map(([label,rows])=>`<section class="publication-message-group"><h3>${label} messages (${rows.length})</h3>${rows.map(row=>{const diff=label==='Changed'?highlightChange(row.before,row.after):null;return `<article class="publication-message"><h4>${escape(row.command)} · ${label==='Added'?'Will be added':label==='Removed'?'Will be removed':'Will be changed'}</h4>${diff?`<p class="help">${row.settingsOnly?'Message settings or position will change; the wording stays the same.':'Highlighted text shows what will be removed and added.'}</p><div class="publication-comparison"><div><strong>Before</strong><p class="publication-message-text">${diff.before}</p></div><div><strong>After</strong><p class="publication-message-text">${diff.after}</p></div></div>${row.details||''}`:`<p class="publication-message-text">${escape(label==='Removed'?row.before:row.after)}</p>`}</article>`;}).join('')}</section>`).join('');
 const settings=changes.filter(c=>{const {messages:a,...before}=c.before||{}, {messages:b,...after}=c.after||{};return canonical(before)!==canonical(after);});
 if(settings.length)html+=`<section><h3>Command settings</h3>${settings.map(c=>`<p><strong>${escape(c.name)}</strong>: ${c.before?'Shared command settings will be updated.':'New shared command will be added.'} ${c.after?.runAt?`Run mode: ${escape(c.after.runAt)}.`:''}</p>${fieldChanges(c.before,c.after,['id','messages'])}`).join('')}</section>`;
 return html||'<p>No message or command changes are needed.</p>';
}
