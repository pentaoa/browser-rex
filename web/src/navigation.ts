import {hosts,localHost,groupedLocalHost,selectedHost,selectHost,hostDescription,type Host} from './hosts';

export interface NavigationWindow {
  window_id: string;
  label: string;
  focused_block_id?: string;
  layers?: {blocks: {block_id: string; label: string}[] | null}[] | null;
}
export interface NavigationView {
  session_id:string;label:string;active_window_id?:string;windows:NavigationWindow[]|null;
  terminal_metadata?:Record<string,{title:string}>;
}
interface NavigationSession { session_id:string;label:string }
interface SessionRow {
  element:HTMLElement;
  items:HTMLElement;
  name:HTMLButtonElement;
  create:HTMLButtonElement;
  summary?:string;
}
interface HostGroup {
  sessions:HTMLElement;
  status:HTMLElement;
  rows:Map<string,SessionRow>;
}
interface SessionSummary { at:number; view?:NavigationView }
const rail=document.querySelector<HTMLElement>('#sidebar-hosts')!;
const horizontal=document.querySelector<HTMLElement>('#horizontal-tabs')!;
const tabs=document.querySelector<HTMLElement>('#windows')!;
const connection=document.querySelector<HTMLElement>('.connection-picker')!;
const toggle=document.querySelector<HTMLButtonElement>('#layout-toggle')!;
const footer=document.querySelector<HTMLElement>('#sidebar-footer')!;
const currentHostCreate=document.querySelector<HTMLButtonElement>('#current-host-create')!;
const groups=new Map<string,HostGroup>();
const sessionLists=new Map<string,NavigationSession[]>();
const views=new Map<string,Map<string,SessionSummary>>();
const loaded=new Map<string,{at:number;endpoint:string}>();
const SUMMARY_MAX_AGE=30_000;
let current:NavigationView|undefined;
let vertical=false;
let controller:AbortController|undefined;
let activeController:AbortController|undefined;
let groupSignature='';
let viewportVisible=true;

function icon(name:string){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.classList.add('icon');svg.setAttribute('aria-hidden','true');
  const use=document.createElementNS(svg.namespaceURI,'use');use.setAttribute('href',`#icon-${name}`);svg.append(use);return svg;
}
export function windowTitle(window: NavigationWindow, metadata?: NavigationView["terminal_metadata"]) {
  const label = window.label?.trim();
  if (label && !/^(?:terminal|window(?:\s+#?(?:\d+|[0-9a-f]{8}(?:-[0-9a-f-]+)?))?)$/i.test(label)) return label;
  const title = metadata?.[window.focused_block_id ?? ""]?.title?.trim();
  if (title) return title;
  for (const layer of window.layers ?? []) {
    const block = window.focused_block_id
      ? layer.blocks?.find(candidate => candidate.block_id === window.focused_block_id)
      : layer.blocks?.[0];
    const name = block?.label?.trim();
    if (name) return name;
  }
  return "Terminal";
}
export function paintTitle(element: Element, title: string, reported = title) {
  const busy = reported.startsWith('⠋ ');
  const text = title.startsWith('⠋ ') ? title.slice(2) : title;
  element.toggleAttribute('data-title-busy', busy);
  if(element.textContent!==text)element.textContent=text;
  return text;
}
function groupHosts():Host[]{return [localHost,...hosts];}
function requestSessionCreation(host:string){
  window.dispatchEvent(new CustomEvent('rexweb:create-session',{detail:host}));
}
currentHostCreate.addEventListener('click',()=>requestSessionCreation(selectedHost||groupedLocalHost()?.id||''));
function rememberSummary(host:string,session:string,view?:NavigationView){
  let summaries=views.get(host);
  if(!summaries)views.set(host,summaries=new Map());
  summaries.set(session,{view,at:performance.now()});
}
function setSessionList(id:string,list:NavigationSession[],endpoint?:string){
  sessionLists.set(id,list);
  if(endpoint!==undefined)loaded.set(id,{at:performance.now(),endpoint});
  const present=new Set(list.map(session=>session.session_id));
  const summaries=views.get(id);
  if(summaries)for(const session of summaries.keys())if(!present.has(session))summaries.delete(session);
}
function renderSessions(host:Host,group:HostGroup){
  const list=sessionLists.get(host.id)??[];
  const present=new Set(list.map(session=>session.session_id));
  for(const [id,row] of group.rows)if(!present.has(id)){
    if(row.items.contains(tabs))horizontal.append(tabs);
    row.element.remove();group.rows.delete(id);
  }
  let cursor=group.sessions.firstElementChild;
  for(const session of list){
    const id=session.session_id;
    let row=group.rows.get(id);
    if(!row){
      const element=document.createElement('section');element.dataset.sessionId=id;
      const bar=document.createElement('div');bar.className='host-session-bar';
      const name=document.createElement('button');name.className='host-group-caption';name.type='button';
      name.addEventListener('click',()=>selectHost(host.id,{session:id}));
      const create=document.createElement('button');create.type='button';create.className='host-row-action';
      create.append(icon('plus'));
      create.addEventListener('click',()=>window.dispatchEvent(new CustomEvent('rexweb:create-tab',{detail:{host:host.id,session:id}})));
      const items=document.createElement('div');items.className='host-group-tabs';
      bar.append(name,create);element.append(bar,items);
      row={element,items,name,create};
      group.rows.set(id,row);
    }
    const label=session.label||'Session';
    const {element,items,name,create}=row;
    if(name.textContent!==label)name.textContent=label;
    name.title=!host.id&&groupedLocalHost()?`Built-in shell · ${label}`:label;
    create.title=`New tab in ${label}`;
    create.setAttribute('aria-label',create.title);
    if(element!==cursor)group.sessions.insertBefore(element,cursor);else cursor=cursor.nextElementSibling;
    if(host.id===selectedHost&&id===current?.session_id){
      name.setAttribute('aria-current','true');
      if(items.firstElementChild!==tabs)items.replaceChildren(tabs);
      row.summary=undefined;
    }else{
      name.removeAttribute('aria-current');
      if(items.contains(tabs))horizontal.append(tabs);
      renderSummary(host,group,row,views.get(host.id)?.get(id)?.view);
    }
  }
  group.status.textContent='No sessions';
  group.status.hidden=list.length>0;
}
function renderSummary(host:Host,group:HostGroup,row:SessionRow,view?:NavigationView){
  const summary=JSON.stringify(view?.windows?.map(w=>[w.window_id,windowTitle(w,view.terminal_metadata),view.terminal_metadata?.[w.focused_block_id??'']?.title]));
  if(row.summary===summary&&row.items.children.length===(view?.windows?.length??0))return;
  row.summary=summary;row.items.replaceChildren();
  if(!view)return;
  for(const entry of view.windows??[]){
    const tab=document.createElement('div');tab.className='window-tab';tab.dataset.active='false';
    const button=document.createElement('button');button.className='tab-select';
    const name=document.createElement('span');name.className='tab-label';
    const title=paintTitle(name,windowTitle(entry,view?.terminal_metadata),view?.terminal_metadata?.[entry.focused_block_id??'']?.title);
    button.append(icon('terminal'),name);button.title=title;
    button.addEventListener('click',()=>selectHost(host.id,{session:view.session_id,window:entry.window_id}));
    const close=document.createElement('button');close.className='tab-close';close.append(icon('close'));
    close.setAttribute('aria-label',`Close tab: ${title}`);close.title='Close tab and its terminals';
    close.addEventListener('click',()=>void (async()=>{
      close.disabled=true;
      try{
        await request(host.id,'api/action',{op:'close-window',session:view.session_id,window:entry.window_id});
        const next=await request(host.id,'api/session?'+new URLSearchParams({session:view.session_id}));
        rememberSummary(host.id,view.session_id,next);
        const latestGroup=groups.get(host.id);
        if(vertical&&latestGroup)renderSessions(host,latestGroup);
      }catch{group.status.textContent='Could not close tab';group.status.hidden=false;close.disabled=false;}
    })());
    tab.append(button,close);row.items.append(tab);
  }
}
function renderGroups(){
  if(!vertical)return;
  const all=groupHosts();
  const merged=groupedLocalHost();
  const signature=JSON.stringify([all,merged?.id]);
  if(signature!==groupSignature){
    // Keep the actual tab strip alive while its group containers change.
    horizontal.append(tabs);rail.replaceChildren();groups.clear();groupSignature=signature;
    let sameMachine:HTMLElement|undefined;
    const ordered=merged?[merged,...hosts.filter(host=>host.id!==merged.id),localHost]:all;
    for(const host of ordered){
      const element=document.createElement('section');
      if(!host.id&&sameMachine){
        element.className='host-backend';
        sameMachine.append(element);
      }else{
        element.className='host-group';element.dataset.host=host.id;
        const button=document.createElement('button');button.className='host-group-heading';
        const name=document.createElement('span');name.textContent=host.label;
        button.append(icon(host.id?'globe':'device'),name);
        button.title=`${host.label} · ${hostDescription(host)}`;
        button.addEventListener('click',()=>selectHost(host.id));
        const heading=document.createElement('div');heading.className='host-group-row';
        const create=document.createElement('button');
        create.type='button';create.className='host-row-action';
        create.title=`New session on ${host.label}`;
        create.setAttribute('aria-label',create.title);
        create.setAttribute('aria-haspopup','dialog');
        create.append(icon('plus'));
        create.addEventListener('click',()=>requestSessionCreation(host.id));
        heading.append(button,create);element.append(heading);rail.append(element);
        if(host.id===merged?.id)sameMachine=element;
      }
      const sessions=document.createElement('div');sessions.className='host-sessions';
      const status=document.createElement('div');status.className='host-group-status';status.textContent='No sessions';
      element.append(status,sessions);
      groups.set(host.id,{sessions,status,rows:new Map()});
    }
  }
  for(const host of all)renderSessions(host,groups.get(host.id)!);
}
async function request(host:string,path:string,body?:Record<string,unknown>,signal?:AbortSignal){
  const url=new URL(path,document.baseURI);if(host)url.searchParams.set('host',host);
  const response=await fetch(url,{signal,...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  if(!response.ok)throw Error(`HTTP ${response.status}`);return response.json();
}
async function readSummaries(host:Host,skip:string|undefined,signal:AbortSignal){
  const sessions=sessionLists.get(host.id)??[];
  for(const {session_id:id} of sessions){
    if(signal.aborted)return;
    const cached=views.get(host.id)?.get(id);
    if(id===skip||(cached&&performance.now()-cached.at<SUMMARY_MAX_AGE))continue;
    let view:NavigationView|undefined;
    try{view=await request(host.id,'api/session?'+new URLSearchParams({session:id}),undefined,signal);}
    catch{view=cached?.view;}
    if(signal.aborted)return;
    if(!sessionLists.get(host.id)?.some(session=>session.session_id===id))continue;
    if(host.id===selectedHost&&current?.session_id===id)continue;
    if(views.get(host.id)?.get(id)!==cached)continue;
    rememberSummary(host.id,id,view);
    const group=groups.get(host.id),row=group?.rows.get(id);
    if(group&&row)renderSummary(host,group,row,view);
  }
}
async function loadBackground(){
  controller?.abort();
  if(!vertical||document.hidden||!viewportVisible)return;
  controller=new AbortController();const signal=controller.signal;
  // Read layout snapshots only, with at most one request in flight per host.
  const queue=groupHosts().filter(host=>host.id!==selectedHost);
  await Promise.allSettled(Array.from({length:Math.min(4,queue.length)},async()=>{
    while(queue.length&&!signal.aborted){
      const host=queue.shift()!;
      try{
        const cached=loaded.get(host.id);
        if(!cached||performance.now()-cached.at>=SUMMARY_MAX_AGE){
          const result=await request(host.id,'api/sessions',undefined,signal);
          if(signal.aborted)return;
          setSessionList(host.id,result.sessions??[],host.endpoint);
          renderSessions(host,groups.get(host.id)!);
        }
        await readSummaries(host,undefined,signal);
      }catch{const group=groups.get(host.id);if(!signal.aborted&&host.id!==selectedHost&&group){group.status.textContent='Connection unavailable';group.status.hidden=false;}}
    }
  }));
}
export function loadOtherSessionTabs(){
  if(activeController||!vertical||document.hidden||!viewportVisible)return;
  const host=groupHosts().find(host=>host.id===selectedHost);
  const session=current?.session_id;
  if(!host||!session)return;
  const job=new AbortController();
  activeController=job;
  void readSummaries(host,session,job.signal).finally(()=>{if(activeController===job)activeController=undefined;});
}
function stopActiveSummaries(){
  activeController?.abort();
  activeController=undefined;
}
export function updateNavigation(view?:NavigationView){
  current=view;
  if(view)rememberSummary(selectedHost,view.session_id,view);
  const active=view?.windows?.find(w=>w.window_id===view.active_window_id);
  const appTitle = view?.terminal_metadata?.[active?.focused_block_id ?? ""]?.title?.trim();
  paintTitle(document.querySelector('#content-title')!,appTitle || (active ? windowTitle(active,view?.terminal_metadata) : "Terminal"));
  if(vertical){
    const group=groups.get(selectedHost);
    const host=groupHosts().find(host=>host.id===selectedHost);
    if(group&&host)renderSessions(host,group);
  }
}
export function updateNavigationSessions(sessions:NavigationSession[]){
  const host=groupHosts().find(host=>host.id===selectedHost);
  const group=groups.get(selectedHost);
  const previous=sessionLists.get(selectedHost)??[];
  if(activeController&&(previous.length!==sessions.length||
    previous.some(({session_id},index)=>session_id!==sessions[index]?.session_id)))stopActiveSummaries();
  setSessionList(selectedHost,sessions,host?.endpoint);
  if(vertical&&group&&host)renderSessions(host,group);
}
function setLayout(value:boolean, remember:boolean){
  vertical=value;document.body.dataset.layout=value?'vertical':'horizontal';
  toggle.setAttribute('aria-pressed',String(value));
  toggle.setAttribute('aria-label',value?'Use horizontal tabs':'Use vertical tabs');toggle.title=toggle.getAttribute('aria-label')!;
  rail.hidden=!value;footer.hidden=!value;
  if(value){document.querySelector('#sidebar-connection')!.append(connection);renderGroups();void loadBackground();loadOtherSessionTabs();}
  else{controller?.abort();stopActiveSummaries();horizontal.append(tabs);document.querySelector('.tab-bar')!.insertBefore(connection,horizontal);}
  if (remember) {
    try { localStorage.setItem('rexweb:tab-layout', value ? 'vertical' : 'horizontal'); } catch {}
  }
  window.dispatchEvent(new Event('rexweb:layout'));
}
toggle.addEventListener('click',()=>setLayout(!vertical,true));
window.addEventListener('rexweb:hosts-changed',()=>{
  const endpoints=new Map(groupHosts().map(host=>[host.id,host.endpoint]));
  for(const [id,entry] of loaded)if(endpoints.get(id)!==entry.endpoint){
    sessionLists.delete(id);views.delete(id);loaded.delete(id);
    if(id===selectedHost)stopActiveSummaries();
  }
  if(vertical){renderGroups();void loadBackground();}
});
window.addEventListener('rexweb:navigate',()=>{
  stopActiveSummaries();
  current=undefined;
  if(vertical){renderGroups();void loadBackground();}
});
window.addEventListener('rexweb:visibility',event=>{
  viewportVisible=!!(event as CustomEvent<boolean>).detail;
  if(viewportVisible)void loadBackground();else{controller?.abort();stopActiveSummaries();}
});
window.addEventListener('pagehide',()=>{controller?.abort();stopActiveSummaries();});
let preference: string | null = null;
try { preference = localStorage.getItem('rexweb:tab-layout'); } catch {}
setLayout(preference !== 'horizontal', false);
