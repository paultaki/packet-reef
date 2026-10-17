import { appRoster, matchesApp } from './app-filter.js';
import { formatRate } from './format.js';
export function createApps({reef, interact, onChange}) {
  const list=document.getElementById('app-list'), search=document.getElementById('app-search');
  const summary=document.getElementById('app-summary'), clear=document.getElementById('app-clear');
  const flowsEl=document.getElementById('app-flows'), rows=new Map(), flowRows=new Map();
  const filterState=document.getElementById('filter-state');
  let snapshot={flows:[]}, selected=null;
  let favorites=new Set();
  try { const saved=JSON.parse(localStorage.getItem('packet-reef-pinned-apps')||'[]');
    if(Array.isArray(saved)) favorites=new Set(saved.filter(x=>typeof x==='string').slice(0,50));
  } catch { /* Storage can be unavailable. Pins still work for this session. */ }
  function pin(name) {
    if(favorites.has(name))favorites.delete(name);else if(favorites.size<50)favorites.add(name);
    try{localStorage.setItem('packet-reef-pinned-apps',JSON.stringify([...favorites]));}catch{}
    render();
    // Reorder only on an explicit pin action, not on each traffic sample.
    for(const [key,row] of [...rows].sort((a,b)=>Number(favorites.has(b[0]))-Number(favorites.has(a[0])))) list.append(row);
  }
  function apply() {
    for(const c of reef.creatures.values())c.group.visible=matchesApp(c.flow,selected);
    for(const c of reef.corals?.values()??[])c.group.visible=matchesApp(c.flow,selected);
  }
  function choose(name) {
    selected=name;interact.clearSelection();reef.setAppFilter(name,snapshot);apply();render();onChange?.(name);
    if(name) {
      const candidates=[...reef.creatures.values()].filter(c=>!c.dying&&!c.dead&&matchesApp(c.flow,name));
      candidates.sort((a,b)=>b.bps-a.bps);
      if(candidates.length) interact.selectFlow(candidates[0].id);
    }
  }
  function render() {
    const query=search.value.trim().toLocaleLowerCase();
    const roster=appRoster(snapshot.flows,selected);
    for(const name of favorites)if(!roster.some(a=>a.name===name))roster.push({name,count:0,bps:0});
    roster.sort((a,b)=>Number(favorites.has(b.name))-Number(favorites.has(a.name)));
    const present=new Set(roster.map(a=>a.name));
    for(const [name,row] of rows)if(!present.has(name)){row.remove();rows.delete(name);}
    let visible=0;
    for(const app of roster) {
      let row=rows.get(app.name);
      if(!row) {
        row=document.createElement('div');row.className='app-entry';
        const pick=document.createElement('button');pick.type='button';pick.className='app-row';
        const dot=document.createElement('span');dot.className='app-initial';dot.textContent=app.name.slice(0,1).toUpperCase();
        const label=document.createElement('span');label.className='app-name';label.textContent=app.name;
        const rate=document.createElement('small');rate.className='app-rate';
        pick.append(dot,label,rate);pick.addEventListener('click',()=>choose(selected===app.name?null:app.name));
        const star=document.createElement('button');star.type='button';star.className='app-pin';star.textContent='☆';
        star.addEventListener('click',()=>pin(app.name));row.append(pick,star);
        rows.set(app.name,row);list.append(row);
      }
      row.hidden=!app.name.toLocaleLowerCase().includes(query);if(!row.hidden)visible++;
      row.querySelector('.app-row').setAttribute('aria-pressed',String(selected===app.name));
      const star=row.querySelector('.app-pin');star.textContent=favorites.has(app.name)?'★':'☆';
      star.setAttribute('aria-label',`${favorites.has(app.name)?'Unpin':'Pin'} ${app.name}`);
      star.setAttribute('aria-pressed',String(favorites.has(app.name)));
      row.querySelector('small').textContent=formatRate(app.bps);
      row.title=`${app.name}: ${app.count} connections`;
    }
    document.getElementById('app-empty').hidden=visible>0;
    clear.hidden=!selected;
    filterState.hidden=!selected;
    filterState.textContent=selected ? 'Viewing '+selected+' / totals remain network-wide' : '';
    const matching=snapshot.flows.filter(f=>matchesApp(f,selected));
    summary.textContent=selected?`${selected} / ${matching.length} connections`:`${roster.length} apps / all connections`;
    const displayed=selected?matching:[];
    const ids=new Set(displayed.map(f=>f.id));
    for(const [id,row] of flowRows)if(!ids.has(id)){row.remove();flowRows.delete(id);}
    for(const flow of displayed) {
      let row=flowRows.get(flow.id);
      if(!row){row=document.createElement('button');row.type='button';row.className='flow-row';row.addEventListener('click',()=>interact.selectFlow(flow.id));flowRows.set(flow.id,row);flowsEl.append(row);}
      const body=reef.creatures.get(flow.id);
      row.disabled=!body || body.dying || body.dead;
      row.title=row.disabled?'Waiting for this connection to enter the reef':'Bring this creature into view';
      row.textContent=`${flow.service || flow.remote || 'Unknown destination'} · ${formatRate((flow.inBps ?? 0)+(flow.outBps ?? 0))}`;
    }
    flowsEl.hidden=!selected;
  }
  const guide=document.getElementById('mobile-guide');
  guide.addEventListener('click',()=>{
    const open=document.body.classList.toggle('show-species');
    guide.setAttribute('aria-expanded',String(open));guide.textContent=open?'Back to apps':'Species guide';
  });
  search.addEventListener('input',render);
  clear.addEventListener('click',()=>choose(null));
  return { update(snap){snapshot=snap;apply();render();}, apply, selected:()=>selected };
}
