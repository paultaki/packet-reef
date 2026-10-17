// App identity stays exact. Query text only narrows the picker, never flow identity.
export const appIdentity = flow => typeof flow?.proc === 'string' && flow.proc.length ? flow.proc : 'Unknown app';
export function appRoster(flows, selected = null) {
  const apps = new Map();
  for (const flow of flows) {
    const name = appIdentity(flow);
    const row = apps.get(name) ?? { name, count: 0, bps: 0 };
    row.count++; row.bps += (flow.inBps ?? 0) + (flow.outBps ?? 0);
    apps.set(name, row);
  }
  if (selected && !apps.has(selected)) apps.set(selected, {name:selected,count:0,bps:0});
  return [...apps.values()].sort((a,b)=>b.bps-a.bps || a.name.localeCompare(b.name));
}
export function matchesApp(flow, selected) { return selected == null || appIdentity(flow) === selected; }
