// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import { useNativeLink } from "./native-links";
import { readRoute } from "./routes";
import React,{useEffect,useRef,useState} from "react";
import { Icon } from "./navigation";
import { t } from "./i18n";
import { useDialogHistory, keepsUnsavedChange } from "./phone-history";
import { Api } from "./api";
import { BrowserApi, NativeApi, importFile, stored } from "./local-books";
import icon from "./icon.svg";
const native=()=>!!window.__TAURI_INTERNALS__;
const invoke=(command,args)=>window.__TAURI_INTERNALS__.invoke(command,args);
const localAuth={signedIn:true,identity:"",token:async()=>null};
export function Workspace({Application,hosted}){
 const [book,setBook]=useState(null),[recent,setRecent]=useState([]),[dialog,setDialog]=useState(null),[error,setError]=useState(""),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false),[settings,setSettings]=useState({reopen:true,automation:false,control_port:7979}),[activity,setActivity]=useState(null);
 const [nativeSignedIn,setNativeSignedIn]=useState(true);
 useEffect(()=>{if(!book||!nativeSignedIn)document.title="Kabacus";},[book,nativeSignedIn]);
 const previous=useRef(null);
 const modal = useRef(null);
 const connectionCheck = useRef(0);
 const clearConnectionCheck = () => { connectionCheck.current++; setError(""); setNotice(""); };
 const dismissDialog = () => { modal.current?.close(); setDialog(null); clearConnectionCheck(); };
 useDialogHistory({ active: !!dialog, busy, onClose: dismissDialog });
 useEffect(() => {
   if (!modal.current || modal.current.open) return;
   modal.current.showModal();
   modal.current.querySelector("[data-autofocus]")?.focus();
 }, [dialog]);
 const [nativeLink, setNativeLink] = useNativeLink();
 const [restoring, setRestoring] = useState(true);
 const input=useRef(),windowId=useRef(window.__KABACUS_WINDOW_ID__||((window.opener&&performance.getEntriesByType("navigation")[0]?.type!=="reload")?crypto.randomUUID():sessionStorage.getItem("kabacus.window"))||crypto.randomUUID());
 const channel=useRef();
 useEffect(()=>{if(native()||!window.BroadcastChannel)return;const bus=new BroadcastChannel("kabacus-windows");channel.current=bus;bus.onmessage=e=>{if(e.data.type==="focus"&&e.data.book===book?.id&&e.data.window!==windowId.current){bus.postMessage({type:"present",request:e.data.request,book:book.id});window.focus();}};return()=>{channel.current=null;bus.close();};},[book?.id]);
 async function focusExisting(id){
  if(!channel.current||book?.id===id)return false;
  const bus=channel.current,request=crypto.randomUUID();
  const present=await new Promise(resolve=>{let timer;const reply=e=>{if(e.data.type==="present"&&e.data.request===request){clearTimeout(timer);bus.removeEventListener("message",reply);resolve(true);}};bus.addEventListener("message",reply);timer=setTimeout(()=>{bus.removeEventListener("message",reply);resolve(false);},150);bus.postMessage({type:"focus",book:id,window:windowId.current,request});});
  if(present)window.open("",`kabacus-${id}`)?.focus();return present;
 }
 sessionStorage.setItem("kabacus.window",windowId.current);
 async function list(){const state=native()?await invoke("workspace_state"):await stored("state","get","workspace");setSettings(state||{reopen:true});setRecent(native()?(state?.recent||[]):[...await stored("books","getAll"),...(state?.recent||[]).filter(s=>s.kind==="remote")]);return state;}
 function current(metadata,api,state){if(book&&book.id!==metadata.id)previous.current=book;const value={...metadata,api,state,activity,remember:async(view,title)=>{
   const record={id:windowId.current,source:metadata.source,bookId:metadata.id,...view,width:window.innerWidth,height:window.innerHeight};
   if(native())await invoke("remember_window",{record,title});
   else{const workspace=await stored("state","get","workspace")||{reopen:true,windows:[]};workspace.windows=(workspace.windows||[]).filter(w=>w.id!==record.id);workspace.windows.push(record);await stored("state","put","workspace",workspace);}
 }};if(!native())window.name=`kabacus-${metadata.id}`;setNativeSignedIn(!metadata.needs_sign_in);setBook(value);setDialog(null);setError("");}
 async function open(source,state){
  setBusy(true);setError("");try{
   if(native()){const metadata=await invoke("open_books",{source});if(metadata.focused)return;current(metadata,new NativeApi(),state);}
   else if(source?.kind==="remote"){
    const url=new URL(source.url);
    if(hosted&&url.origin===location.origin){
     current({id:location.origin,name:location.host,filename:location.host,location:hosted.identity,local:false,source:{...source,url:url.origin}},new Api(hosted.token),state);
    }else{location.assign(`${url.origin}/app/?connect=1`);return;}
   }
   else{const record=typeof source==="string"?await stored("books","get",source):source;if(await focusExisting(record.id))return;const api=await BrowserApi.open(record);current({id:record.id,name:record.name,filename:record.filename,local:true,location:record.handle?record.filename:t("Browser storage"),source:{kind:"browser",id:record.id}},api,state);}
   await list();
  }catch(e){setError(String(e.message||e));}finally{setBusy(false);}
 }
 // The browser lost this window's id (an installed app relaunch): reopen the latest window here unless that needs a click (file permission, or popups for several windows).
 async function resume(state){
  const single=matchMedia("(display-mode: standalone)").matches||navigator.standalone,item=state.windows.at(-1);
  if(state.windows.length>1&&!single)return false;
  if(item.source?.kind!=="remote"){const record=await stored("books","get",item.bookId);if(!record||record.handle&&(await record.handle.queryPermission({mode:"readwrite"}))!=="granted")return false;}
  windowId.current=item.id;sessionStorage.setItem("kabacus.window",item.id);
  if(state.windows.length>1)await stored("state","put","workspace",{...state,windows:[item]});
  await open(item.source?.kind==="remote"?item.source:item.bookId,item);return true;
 }
 useEffect(()=>{list().then(async state=>{
   const params=new URLSearchParams(location.search);
   const selected=params.get("books");
   if(!native()&&selected){await open(selected,(state?.windows||[]).find(w=>w.bookId===selected));return;}
   if(!native()&&params.has("welcome"))return;
   const own=(state?.windows||[]).find(w=>w.id===windowId.current);
   if(!native()&&hosted&&(params.has("connect")||readRoute()||sessionStorage.getItem("kabacus.connect")||state?.reopen&&own?.source?.kind==="remote")){
    sessionStorage.removeItem("kabacus.connect");
    const record={id:location.origin,name:location.host,filename:location.host,location:hosted.identity,local:false,source:{kind:"remote",url:location.origin,name:location.host}};
    current(record,new Api(hosted.token),own);return;
   }
   if(state?.reopen&&state.windows?.length){
    if(native()){const restored=await invoke("restore_windows");if(restored?.source)await open(restored.source,restored);}
    else if(own?.source?.kind==="browser")await open(own.bookId,own);
    else if(!(await resume(state)))setDialog({kind:"reopen",windows:state.windows});
   }
 }).catch(e=>setError(String(e.message||e))).finally(()=>setRestoring(false));
 if("launchQueue"in window)window.launchQueue.setConsumer(async params=>{for(const handle of params.files||[]){const api=await importFile(await handle.getFile(),handle);current({id:api.record.id,name:api.record.name,filename:api.record.filename,local:true,source:{kind:"browser",id:api.record.id}},api);}});
 },[]);
 useEffect(() => {
   if (restoring || !nativeLink || book?.source?.url?.replace(/\/$/, "") === nativeLink.server) return;
   if (keepsUnsavedChange()) { setNativeLink(null); return; }
   const source = recent.find(item => item.kind === "remote" && item.url.replace(/\/$/, "") === nativeLink.server);
   if (source) open(source);
   else setDialog({ kind: "connect", url: nativeLink.server });
 }, [nativeLink, restoring]);
 useEffect(()=>{if(!native())return;const timer=setInterval(()=>invoke("agent_activity").then(setActivity).catch(()=>{}),500);return()=>clearInterval(timer);},[]);
 async function chooseFile(create=false){
  setError("");try{
   if(native()){const path=await invoke("choose_books",{save:create});if(!path)return;if(create)setDialog({kind:"new",path});else await open({kind:"local",path,name:path.split(/[\\/]/).pop().replace(/\.kabacus$/i,"")});}
   else if(create){let handle;if(window.showSaveFilePicker){handle=await window.showSaveFilePicker({suggestedName:"Household.kabacus",types:[{description:"Kabacus",accept:{"application/x-kabacus":[".kabacus"]}}]});if((await handle.getFile()).size)throw new Error(t("These books already exist. Choose a different file name."));}setDialog({kind:"new",handle});}
   else if(window.showOpenFilePicker){const[handle]=await window.showOpenFilePicker({multiple:false,types:[{description:"Kabacus",accept:{"application/x-kabacus":[".kabacus"]}}]});const api=await importFile(await handle.getFile(),handle);await open(api.record);}
   else input.current.click();
  }catch(e){if(e.name!=="AbortError")setError(String(e.message||e));}
 }
 async function fileAction(id){
  if(id==="welcome"){
   if(native()&&previous.current?.source){await open(previous.current.source,previous.current.state);return;}
   const target=sessionStorage.getItem("kabacus.return");
   if(!native()&&target){sessionStorage.removeItem("kabacus.return");location.assign(target);return;}
   setBook(null);sessionStorage.removeItem("kabacus.connect");return;
  }
  if(["new","open","recent","connect","close"].includes(id)&&keepsUnsavedChange())return;
  if(id==="new-window"){if(native())await invoke("new_window");else window.open(location.pathname.startsWith("/app/") ? "/app/?welcome" : "/?welcome","_blank");}
  else if(id==="new")await chooseFile(true);
  else if(id==="open")await chooseFile();
  else if(id==="recent"||id==="connect")setDialog({kind:id});
  else if(id==="save-copy"){if(native())await invoke("save_copy");else await book.api.saveCopy();}
  else if(id==="close"||id==="quit"){if(native())await invoke(id==="close"?"close_window":"quit");else{const state=await stored("state","get","workspace")||{reopen:true,windows:[]};state.windows=(state.windows||[]).filter(w=>w.id!==windowId.current);await stored("state","put","workspace",state);setBook(null);document.title="Kabacus";if(window.opener)window.close();}}
 }
 useEffect(()=>{
   if(!native())return;
   invoke("configure_menu",{labels:Object.fromEntries([["file","File"],["new-window","New Window"],["new","New Books…"],["open","Open Books…"],["recent","Open Recent"],["save-copy","Save a Copy As…"],["close","Close Window"],["connect","Connect to a Server…"],["quit","Quit"]].map(([id,label])=>[id,t(label)]))}).catch(()=>{});
   const action=e=>fileAction(e.detail).catch(e=>setError(String(e.message||e)));const quit=()=>{invoke("approve_quit",{approved:!keepsUnsavedChange()}).catch(e=>setError(String(e.message||e)));};window.addEventListener("kabacus-file-action",action);window.addEventListener("kabacus-quit-check",quit);return()=>{window.removeEventListener("kabacus-file-action",action);window.removeEventListener("kabacus-quit-check",quit);};
 },[book]);
 useEffect(()=>{const keyboard=e=>{if(modal.current?.open||!(e.ctrlKey||e.metaKey))return;const key=e.key.toLowerCase();let action;if(key==="o")action="open";if(e.shiftKey&&key==="n")action="new-window";if(e.shiftKey&&key==="s")action="save-copy";if(e.shiftKey&&key==="w")action="close";if(key==="q")action="quit";if(action){e.preventDefault();fileAction(action).catch(e=>setError(String(e.message||e)));}};window.addEventListener("keydown",keyboard);return()=>window.removeEventListener("keydown",keyboard);},[book]);
 async function setup(event){event.preventDefault();const form=Object.fromEntries(new FormData(event.currentTarget));setBusy(true);setError("");try{
  if(native()){const metadata=await invoke("new_books",{path:dialog.path,name:form.name,currency:form.currency,account:form.account});current({...metadata,setup:true},new NativeApi());}
  else{const api=await BrowserApi.create({...form,handle:dialog.handle});current({id:api.record.id,setup:true,name:form.name,filename:api.record.filename,local:true,location:dialog.handle?api.record.filename:t("Browser storage"),source:{kind:"browser",id:api.record.id}},api);}
  await list();
 }catch(e){setError(String(e.message||e));}finally{setBusy(false);}}
 async function connect(event){event.preventDefault();clearConnectionCheck();const form=Object.fromEntries(new FormData(event.currentTarget));try{
  const url=new URL(form.url);if(url.protocol!=="https:"||url.username||url.password||url.pathname!=="/"||url.search||url.hash)throw new Error(t("The server address must start with https://"));
  if(native()){const metadata=await invoke("connect_server",{origin:url.origin,privateCa:form.ca||""});current(metadata,new NativeApi());await list();}
  else{const state=await stored("state","get","workspace")||{reopen:true,windows:[]};state.recent=[{kind:"remote",url:url.origin,name:url.host},...(state.recent||[]).filter(s=>s.url!==url.origin)].slice(0,20);await stored("state","put","workspace",state);const back=new URL(location.href);back.search="";if(book?.local)back.searchParams.set("books",book.id);const target=new URL(`${url.origin}/app/`);target.searchParams.set("connect","1");target.searchParams.set("returnTo",back.href);sessionStorage.setItem("kabacus.connect","1");location.assign(target.href);}
 }catch(e){setError(String(e.message||e));}}
 async function testConnection(event) {
  const form = event.currentTarget.form;
  if (!form.reportValidity()) return;
  clearConnectionCheck();
  const check = connectionCheck.current;
  try {
   if (native()) await invoke("test_server", { origin: form.elements.url.value, privateCa: form.elements.ca?.value || "" });
   else {
    const response = await fetch(`${new URL(form.elements.url.value).origin}/version`, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(response.statusText);
   }
   if (connectionCheck.current === check) setNotice(t("Connected"));
  } catch (e) {
   if (connectionCheck.current === check) {
    setError(e.name === "TypeError" || e.name === "TimeoutError" ? t("Can't reach kabacus-server. Is it running?") : String(e.message || e));
   }
  }
 }
 return <>
  <input ref={input} hidden type="file" accept=".kabacus" onChange={async e=>{const file=e.target.files[0];e.target.value="";if(file)try{const api=await importFile(file);await open(api.record);}catch(e){setError(String(e.message||e));}}}/>
  {book?<Application nativeLink={nativeLink} key={book.id||book.name} auth={!book.local&&hosted?hosted:!book.local&&native()?{...localAuth,signedIn:nativeSignedIn,identity:book.location,signOut:book.oauth===false?undefined:async()=>{await invoke("sign_out");setNativeSignedIn(false);},signIn:async()=>{const source=book.source;const metadata=await invoke("connect_server",{origin:source.url,privateCa:source.private_ca||""});current(metadata,new NativeApi(),book.state);}}:localAuth} book={{...book,activity,recent,openRecent:open,settings,onSettings:async change=>{const state={...settings,...change};if(native())await invoke("save_workspace_settings",{settings:state});else await stored("state","put","workspace",state);setSettings(state);}}} onFileAction={id=>fileAction(id).catch(e=>setError(String(e.message||e)))}/>:<main className="welcome"><img src={icon} alt=""/><h1>{t("Welcome to Kabacus")}</h1><p>{t("Keep your books on this computer. Kabacus saves each change.")}</p><div className="welcome-actions"><button onClick={()=>chooseFile(true)} disabled={busy}>{t("New Books…")}</button><button className="secondary" onClick={()=>chooseFile()} disabled={busy}>{t("Open Books…")}</button><button className="quiet" onClick={()=>setDialog({kind:"connect"})}>{t("Connect to a Server…")}</button></div><h2>{t("Open Recent")}</h2>{recent.map((source,i)=><div className="recent-row" key={source.id||i}><button className="quiet" onClick={()=>open(source)}>{source.name||source.filename||source.url||source.path}</button><button className="quiet" aria-label={t("New Window")} title={t("New Window")} onClick={()=>native()?invoke("new_window",{source}):window.open(`?books=${source.id}`,`kabacus-${source.id}`)}><Icon name="Window" /></button></div>)}</main>}
  {dialog&&<dialog ref={modal} className="workspace-dialog" aria-labelledby="workspace-dialog-title" onCancel={event => { event.preventDefault(); if (!busy) dismissDialog(); }}><div className="workspace-dialog-body"><button className="quiet close-dialog" disabled={busy} onClick={dismissDialog}>{t("Cancel")}</button>
   {dialog.kind==="new"&&<><h2 id="workspace-dialog-title">{t("New Books…")}</h2><form onSubmit={setup}><label>{t("Name")}<input name="name" defaultValue="Household" required data-autofocus/></label><label>{t("Currency")}<input name="currency" defaultValue="USD" required pattern="[A-Za-z0-9]+"/></label><label>{t("First account")}<input name="account" defaultValue="assets:bank:checking" required/></label><button disabled={busy}>{t("Create books")}</button></form></>}
   {dialog.kind==="connect"&&<><h2 id="workspace-dialog-title">{t("Connect to a Server…")}</h2><form onSubmit={connect} onChange={clearConnectionCheck}><label>{t("Server address")}<input key={dialog.url} name="url" type="url" defaultValue={dialog.url || ""} placeholder="https://books.example.org" required data-autofocus/></label>{native()&&<label>{t("Private CA")}<input name="ca"/></label>}<button>{t("Connect")}</button><button type="button" className="secondary" onClick={testConnection}>{t("Test connection")}</button></form></>}
   {dialog.kind==="recent"&&<><h2 id="workspace-dialog-title">{t("Open Recent")}</h2>{recent.map((source,i)=><button key={i} className="recent-row quiet" onClick={()=>open(source)}>{source.name||source.filename||source.path||source.url}</button>)}</>}
   {dialog.kind==="reopen"&&<><h2 id="workspace-dialog-title">{t("Pick up where you left off")}</h2><p>{t("Allow editing again")}</p><button onClick={async()=>{const windows=dialog.windows;for(let i=0;i<windows.length;i++){const item=windows[i];if(i===0)await open(item.source?.kind==="remote"?item.source:item.bookId,item);else if(item.source?.kind==="remote")window.open(`${item.source.url}/app/?connect=1`,`kabacus-${item.source.url}`);else window.open(`?books=${item.bookId}`,`kabacus-${item.bookId}`);}}}>{t("Reopen")}</button></>}
   {notice&&<p role="status">{notice}</p>}
   {error&&<p role="alert" className="banner error">{error}</p>}
  </div></dialog>}
  {error&&!dialog&&<div className="save-toast" role="alert">{error}<button className="quiet" onClick={()=>setError("")}>{t("Close")}</button></div>}
 </>;
}
