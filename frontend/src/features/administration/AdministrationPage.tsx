import { t, useLocale } from '../../shared/i18n/locale'
import {useEffect,useRef,useState,type FormEvent} from 'react'
import {Link,useBlocker,useSearchParams} from 'react-router'
import {useAuth} from '../auth/auth-context'
import type {CurrentUser} from '../auth/contracts'
import {useWarehouseScope} from '../../app/warehouse-scope'
import {query,type Path} from '../catalog/contracts'
import {useCatalogRead} from '../catalog/read'
import {Button,Card,Dialog,Input,Notification,PageHeader,Pagination,Select,Status,Table,Unauthorized} from '../../shared/ui/controls'
import {adminError,assignments,editableRole,ids,password,permissionAssignable,registry,roleDetails,userDetails,userPage,username,type Named} from './contracts'
import {BusinessValue} from '../../shared/ui/BusinessValue'
import {EntityReference} from '../catalog/EntityReference'
import {assignmentReview,permissionGroup} from './presentation'
import {ReferencePicker} from '../catalog/Lookup'
import {PasswordField,passwordGuidance} from '../../shared/ui/PasswordField'

type Command={path:Path;method:'POST'|'PUT'|'PATCH';body?:unknown;title:string;description:string|(()=>string);passwordTarget?:{id:string;username:string}}
export function AdministrationPage({roles=false}:{roles?:boolean}){
  useLocale()

 const {state}=useAuth();const [params]=useSearchParams()
 if(state.status!=='authenticated'||!(roles?state.user.permissions.includes('ROLE_READ')||state.user.permissions.includes('PERMISSION_READ'):state.user.permissions.includes('USER_READ')))return <Unauthorized/>
 if(roles&&params.get('id')&&!state.user.permissions.includes('ROLE_READ'))return <Unauthorized/>
 return <AdministrationWorkspace key={String(roles)+params.toString()+JSON.stringify(state.user)} roles={roles} user={state.user}/>
}
function CheckSet({items,selected,change,label,disabled,canChoose,initial=selected}:{initial?:string[];items:Named[];selected:string[];change:(ids:string[])=>void;label:string;disabled?:boolean;canChoose?:(item:Named)=>boolean}){
  useLocale()

 const [search,setSearch]=useState('');const [selectedOnly,setSelectedOnly]=useState(false)
 const groups=new Map<string,Named[]>();for(const item of items.filter(v=>(!selectedOnly||selected.includes(v.id))&&(v.code+' '+v.name).toLowerCase().includes(search.toLowerCase()))){const group=label==='Permissions'?permissionGroup(item.code):t("Assigned roles");groups.set(group,[...(groups.get(group)??[]),item])}
 return <fieldset className="assignment-panel"><legend>{t(label)}</legend><label>{t("Find ")}{t(label.toLowerCase())}<Input type="search" value={search} onChange={e=>setSearch(e.target.value)}/></label>
 <label className="catalog-check"><input type="checkbox" data-view-only checked={selectedOnly} onChange={e=>setSelectedOnly(e.target.checked)}/>{t("Selected assignments only")}</label>
 {!groups.size&&<p>{t("No assignments match this view. Hidden selections are retained.")}</p>}
 {[...groups].map(([group,values])=><details className="permission-section" key={group+search+selectedOnly} open={Boolean(search)||label!=='Permissions'}><summary>{t(group)} | {values.filter(item=>selected.includes(item.id)).length} {t(" selected / ")}{values.length} {t(" shown")}</summary><div className="permission-group">{values.map(item=><label className="catalog-check" key={item.id}><input type="checkbox" checked={selected.includes(item.id)} disabled={disabled||Boolean(canChoose&&!canChoose(item))} onChange={e=>change(e.target.checked?[...selected,item.id]:selected.filter(id=>id!==item.id))}/><span><strong>{item.code}</strong><small>{t(item.name)}</small></span></label>)}</div></details>)}
 <p role="status">{selected.length} {t(" selected. Saving replaces the complete assignment, including selections hidden by search.")}</p><p className="assignment-review">{assignmentReview(initial,selected,items)}</p></fieldset>
}
function WarehouseAssignments({id,revision,self,propose,canDiscover,onDirty}:{onDirty:()=>void;id:string;revision:number;self:boolean;propose:(v:Command)=>void;canDiscover:boolean}){
  useLocale()

 const result=useCatalogRead(`/users/${id}/warehouses`,revision,assignments)
 return <Card><h2>{t("Administrative warehouse assignments")}</h2><p>{t("Explicit assignments are separate from the workspace selector. ADMIN global active-warehouse access does not require assignment rows. Inactive references confer no operational scope.")}</p>
 {!result.data?<ReadState error={result.error} retry={result.refresh}/>:<WarehouseEditor key={JSON.stringify(result.data)} id={id} initial={result.data} self={self} propose={propose} onDirty={onDirty} canDiscover={canDiscover}/>}
 </Card>
}
function WarehouseEditor({id,initial,self,propose,canDiscover,onDirty}:{onDirty:()=>void;id:string;initial:ReturnType<typeof assignments>;self:boolean;propose:(v:Command)=>void;canDiscover:boolean}){
  useLocale()

 const [selected,setSelected]=useState(initial.map(v=>v.warehouseId));const [picked,setPicked]=useState('')
 const [error,setError]=useState('')
 function add(){try{ids([picked],1);if(selected.length>=1000)throw new Error();setSelected([...selected,picked]);onDirty();setError('')}catch{setError(t("Select a canonical positive warehouse identifier; at most 1000 assignments are supported."))}}
 return <><Table><caption>{t("Persisted assignment evidence")}</caption><thead><tr><th>{t("Warehouse ID")}</th><th>{t("Assigned by")}</th><th>{t("Assigned at")}</th></tr></thead><tbody>{initial.map(row=><tr key={row.warehouseId}><td><EntityReference resource="warehouses" id={row.warehouseId}/> {canDiscover&&<Link to={'/workspace/warehouses?id='+row.warehouseId}>{t("Inspect warehouse metadata")}</Link>}</td><td>{row.assignedBy}</td><td><BusinessValue value={row.assignedAt} date/></td></tr>)}</tbody></Table>
 <fieldset disabled={self}><legend>{t("Replace explicit warehouses")}</legend>{canDiscover?<ReferencePicker name="warehouseId" label={t("Assignment warehouse")} resource="warehouses" optional onPick={setPicked}/>:<label>{t("Assignment warehouse ID")}<Input value={picked} onChange={e=>setPicked(e.target.value)} pattern="[1-9][0-9]*"/></label>}
 <Button disabled={!picked||selected.includes(picked)} onClick={add}>{t("Add warehouse")}</Button>{error&&<Notification error>{t(error)}</Notification>}
 <p className="assignment-review">{assignmentReview(initial.map(v=>v.warehouseId),selected,[])}</p><ul>{selected.map(value=><li key={value}>{t("Warehouse ")}{value} {initial.some(a=>a.warehouseId===value)&&<small>{t("Retained reference; inactive assignments confer no operational scope")}</small>} <Button onClick={()=>{setSelected(selected.filter(v=>v!==value));onDirty()}}>{t("Remove warehouse ")}{value}</Button></li>)}</ul>
 <Button onClick={()=>propose({path:`/users/${id}/warehouses`,method:'PUT',body:{warehouseIds:ids(selected,1000)},title:'Replace warehouse assignments',description:()=>t("{0} Replace the full explicit set for account {1} with {2} warehouses. Removed scope takes effect on subsequent requests.", {0: assignmentReview(initial.map(v=>v.warehouseId),selected,[]), 1: id, 2: selected.length})})}>{t("Save warehouse assignments")}</Button></fieldset>{self&&<p>{t("Self-assignment changes are prohibited.")}</p>}</>
}
function ReadState({error,retry}:{error:unknown;retry:()=>void}){
  useLocale()
return error?<Notification error>{adminError(error)}<Button onClick={retry}>{t("Reload details")}</Button></Notification>:<p role="status">{t("Loading authoritative administration data…")}</p>}
function AccountAccess({user}:{user:CurrentUser}){
  useLocale()
  const {options}=useWarehouseScope()
  const groups=new Map<string,string[]>()
  for(const code of user.permissions){
    const group=permissionGroup(code)
    const codes=groups.get(group)??[]
    codes.push(code)
    groups.set(group,codes)
  }
  const scope=user.warehouseScope
  const warehouseCodes=new Map(options.map(w=>[w.id,w.code]))
  const warehouses=scope.warehouseIds.map(id=>warehouseCodes.get(id)??'#'+id)
  return <div className="account-access">
    <span>{t("Assigned roles: ")}<strong>{user.roles.join(', ')||t("None")}</strong></span>
    <span>{t("Operational scope: ")}<strong>{scope.globalAccess?t("Global active warehouses"):
      warehouses.length>3?t("{0} assigned warehouses",{0:warehouses.length}):warehouses.join(', ')||t("No active warehouses")}</strong></span>
    <details>
      <summary>{t("Permissions")} ({user.permissions.length})</summary>
      <p>{t("Current /auth/me: ")}{user.username}{t(" · account ")}{user.id}</p>
      {!scope.globalAccess&&warehouses.length>3&&<p>{t("Operational scope: ")}{warehouses.join(', ')}</p>}
      <div className="access-modules">
        {[...groups].map(([group,codes])=><section key={group}>
          <h3>{t(group)}</h3>
          <ul>{codes.map(code=><li key={code}><code>{code}</code></li>)}</ul>
        </section>)}
      </div>
    </details>
  </div>
}

function AccountFilters({roles,warehouseRead,apply}:{
  roles?:Named[]; warehouseRead:boolean; apply:(filters:Record<string,string>)=>void
}){
  useLocale()
  const [warehouse,setWarehouse]=useState('')
  const [appliedWarehouse,setAppliedWarehouse]=useState('')
  const [reset,resetPicker]=useState(0)
  return <form className="catalog-filters account-filters" onSubmit={event=>{
    event.preventDefault()
    setAppliedWarehouse(warehouse)
    apply(Object.fromEntries(new FormData(event.currentTarget) as Iterable<[string,string]>))
  }} onReset={()=>{setWarehouse('');setAppliedWarehouse('');resetPicker(n=>n+1);apply({})}}>
    <label>{t("Search username")}<Input type="search" name="search" maxLength={80}/></label>
    <label>{t("Account status")}<Select name="status"><option value="">{t("All statuses")}</option>
      {['ACTIVE','INACTIVE','LOCKED'].map(v=><option key={v} value={v}>{t(v)}</option>)}</Select></label>
    {roles&&<label>{t("Role filter")}<Select name="roleId"><option value="">{t("All roles")}</option>
      {roles.map(r=><option key={r.id} value={r.id}>{r.code}</option>)}</Select></label>}
    <div className="filter-buttons">
      <Button type="submit">{t("Filter accounts")}</Button>
      <Button type="reset" className="secondary">{t("Clear filters")}</Button>
    </div>
    {warehouseRead&&<details className="assignment-filter" onChange={event=>{
      const field=event.target
      if(field instanceof HTMLSelectElement)setWarehouse(field.value?field.selectedOptions[0].text:'')
    }}>
      <summary>{t("More filters")}
        {appliedWarehouse&&<span>{t("Assigned warehouse")} · {appliedWarehouse}</span>}
        {warehouse!==appliedWarehouse&&<span>{t("Pending selection")} · {warehouse||t("None")}</span>}
      </summary>
      <p>{t("Filter accounts by assignment without changing the workspace warehouse.")}</p>
      <div className="catalog-filters">
        <ReferencePicker key={reset} name="warehouseId" label={t("Assigned warehouse")}
          searchLabel={t("Find warehouse by name or code")} resource="warehouses" optional/>
      </div>
    </details>}
  </form>
}

function AdministrationWorkspace({roles,user}:{roles:boolean;user:CurrentUser}){
  useLocale()

 const {session}=useAuth();const [params]=useSearchParams();const id=params.get('id')
 const grants=user.permissions;const has=(p:string)=>grants.includes(p)
 const [revision,revise]=useState(0);const [page,setPage]=useState(0);const [filters,setFilters]=useState<Record<string,string>>({});const [error,setError]=useState('');const [notice,setNotice]=useState('');const [command,setCommand]=useState<Command|null>(null);const [busy,setBusy]=useState(false);const lock=useRef(false)
 const allRoles=useCatalogRead(has('ROLE_READ')?'/roles':null,revision,registry)
 const permissions=useCatalogRead(roles&&has('PERMISSION_READ')?'/permissions':null,revision,registry)
 const users=useCatalogRead(!roles&&!id?query('/users',{...filters,page,size:20}):null,revision,userPage)
 const detail=useCatalogRead(!roles&&id?`/users/${id}`:null,revision,userDetails)
 const role=useCatalogRead(roles&&id?`/roles/${id}`:null,revision,roleDetails)
 const [selectedRoles,selectRoles]=useState<string[]|null>(null);const [selectedPermissions,selectPermissions]=useState<string[]|null>(null)
 const [resetConfirmed,setResetConfirmed]=useState(false)
 const dirty=useRef(false);const blocker=useBlocker(()=>dirty.current||busy)
 useEffect(()=>{const warn=(event:BeforeUnloadEvent)=>{if(dirty.current||busy){event.preventDefault();event.returnValue=''}};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)},[busy])
 const current=detail.data;const self=id===user.id
 function propose(value:Command){setError('');setResetConfirmed(false);setCommand(value)}
 function form(event:FormEvent<HTMLFormElement>,build:(data:FormData)=>Command){event.preventDefault();try{const data=new FormData(event.currentTarget);const next=build(data);event.currentTarget.reset();dirty.current=false;propose(next)}catch(e){setError(e instanceof Error?e.message:t("Review the form."))}}
 async function execute(){if(!command||lock.current||(command.passwordTarget&&!resetConfirmed))return;lock.current=true;setBusy(true);setError('');try{
  await session.api({...command,decode:()=>null});dirty.current=false;setCommand(null);setNotice(command.passwordTarget?t("Password reset for {0} (account {1}). All of their sessions ended; they must sign in again. Your session remains active.",{0:command.passwordTarget.username,1:command.passwordTarget.id}):t("Administrative change confirmed. Authoritative details refreshed."));selectRoles(null);selectPermissions(null);revise(n=>n+1);await session.refreshIdentity()
 }catch(failure){setCommand(null);setError(adminError(failure));revise(n=>n+1)}finally{lock.current=false;setBusy(false)}}
 return <section onChangeCapture={event=>{const element=event.target as HTMLElement;if(element instanceof HTMLInputElement&&(element.type==='search'||element.hasAttribute('data-view-only')))return;if(element.closest('form')?.classList.contains('catalog-filters'))return;dirty.current=true}}>{blocker.state==='blocked'&&<Notification>{t("Discard unsaved administration changes?")}<Button onClick={()=>{dirty.current=false;setCommand(null);blocker.proceed()}}>{t("Discard administration changes")}</Button><Button onClick={()=>blocker.reset()}>{t("Keep editing")}</Button></Notification>}<PageHeader title={roles?t("Roles and permissions"):t("User administration")}/>
 {Boolean(roles||id)&&<><p>{t("Company administration · current workspace warehouse selection does not constrain assignment editing.")}</p>
 <details><summary>{t("Your authoritative effective access")}</summary><p>{t("Current /auth/me: ")}{user.username} {t(" · account ")}{user.id}</p><p>{t("Assigned roles: ")}{user.roles.join(', ')||t("None")}</p><p>{t("Operational scope: ")}{user.warehouseScope.globalAccess?t("Global active warehouses"):user.warehouseScope.warehouseIds.join(', ')||t("No active warehouses")}</p><p>{grants.join(' · ')}</p></details></>}
 {error&&<Notification error>{t(error)}</Notification>}{notice&&<Notification>{t(notice)}</Notification>}
 {roles?<><Card><h2>{t("System roles")}</h2>{allRoles.data?<Table><thead><tr><th>{t("Code")}</th><th>{t("Name")}</th><th>{t("Details")}</th></tr></thead><tbody>{allRoles.data.map(r=><tr key={r.id}><td><Status>{r.code}</Status></td><td>{t(r.name)}</td><td><Link to={'?id='+r.id}>{t("Inspect role ")}{r.code}</Link></td></tr>)}</tbody></Table>:has('ROLE_READ')?<ReadState error={allRoles.error} retry={allRoles.refresh}/>:<p>{t("ROLE_READ is required to inspect roles.")}</p>}<p>{t("Role creation, deletion and renaming are not supported.")}</p></Card>
 {id&&(!role.data?<ReadState error={role.error} retry={role.refresh}/>:<Card><h2>{t("Role ")}{role.data.role.code}</h2><p>{t("Authoritative role permissions, not an effective-access calculation for another account.")}</p>
 {has('PERMISSION_READ')&&!permissions.data?<ReadState error={permissions.error} retry={permissions.refresh}/>:<CheckSet key={id+revision} label="Permissions" initial={role.data.permissions.map(p=>p.id)} items={permissions.data??role.data.permissions} selected={selectedPermissions??role.data.permissions.map(p=>p.id)} change={selectPermissions} disabled={!has('ROLE_MANAGE')||!has('PERMISSION_READ')||!editableRole(role.data.role.code,user.roles)} canChoose={p=>permissionAssignable(p.code,grants)}/>}
 {has('ROLE_MANAGE')&&has('PERMISSION_READ')&&editableRole(role.data.role.code,user.roles)&&<Button disabled={!permissions.data} onClick={()=>propose({path:`/roles/${id}/permissions`,method:'PUT',body:{permissionIds:ids(selectedPermissions??role.data!.permissions.map(p=>p.id),200)},title:'Replace role permissions',description:()=>t("{0} Replace all permissions for {1}. This affects every assigned account on subsequent requests.", {0: assignmentReview(role.data!.permissions.map(p=>p.id),selectedPermissions??role.data!.permissions.map(p=>p.id),permissions.data??[]), 1: role.data!.role.code})})}>{t("Save role permissions")}</Button>}
 {!editableRole(role.data.role.code,user.roles)&&<p>{t("ADMIN permissions and roles held by your current account are protected from editing.")}</p>}</Card>)}
 {has('PERMISSION_READ')&&permissions.data&&<Card><details><summary>{t("Permission registry")}</summary><h2>{t("Permission registry")}</h2><p>{permissions.data.length} {t(" authoritative permissions. Global warehouse and adjustment cost-write authority remain reserved for ADMIN.")}</p><Table><thead><tr><th>{t("Code")}</th><th>{t("Name")}</th><th>{t("ID")}</th></tr></thead><tbody>{permissions.data.map(p=><tr key={p.id}><td>{p.code}</td><td>{t(p.name)}</td><td>{p.id}</td></tr>)}</tbody></Table></details></Card>}</>:<>
 {!id?<><Card><h2>{t("Accounts")}</h2>
   <AccountAccess user={user}/>
   <AccountFilters roles={allRoles.data} warehouseRead={has('WAREHOUSE_READ')}
     apply={values=>{setFilters(values);setPage(0)}}/>
 {!users.data?<ReadState error={users.error} retry={users.refresh}/>:<><Table className="account-table"><caption>{t("Accounts ordered by username and identifier")}</caption><thead><tr><th>{t("Account ID")}</th><th>{t("Username")}</th><th>{t("Status")}</th><th>{t("Temporary lock")}</th><th>{t("Details")}</th></tr></thead><tbody>{users.data.rows.map(a=><tr key={a.id}><td>{a.id}</td><td>{a.username}</td><td><Status>{a.status}</Status></td><td>{a.lockedUntil?<BusinessValue value={a.lockedUntil} date/>:t("None")}</td><td><Link to={'?id='+a.id}>{t("Open account ")}{a.username}</Link></td></tr>)}</tbody></Table>{!users.data.rows.length&&<p>{t("No matching accounts.")}</p>}<Pagination page={page} hasNext={BigInt((page+1)*20)<users.data.total} change={setPage}/></>}</Card>
 {has('USER_CREATE')&&<Card><details><summary>{t("Create account")}</summary><h2>{t("Create account")}</h2><form onSubmit={e=>form(e,data=>({path:'/users',method:'POST',body:{username:username(String(data.get('username'))),password:password(String(data.get('password'))),status:String(data.get('status')),roleIds:[],warehouseIds:[]},title:'Create account',description:'Create an account without roles or explicit warehouse assignments. Assign access separately after creation.'}))}><label>{t("New username")}<Input name="username" maxLength={80} required autoComplete="off"/></label><label>{t("Initial password")}<Input name="password" type="password" required autoComplete="new-password" minLength={12} maxLength={72}/></label><label>{t("Initial status")}<Select name="status"><option value={"ACTIVE"}>{t("ACTIVE")}</option><option value={"INACTIVE"}>{t("INACTIVE")}</option></Select></label><p>{t("Passwords require 12 characters and no more than 72 UTF-8 bytes. Credentials are cleared from the form before confirmation.")}</p><Button type="submit">{t("Review account creation")}</Button></form></details></Card>}</>:<>
 <Link to="/workspace/users">{t("Back to accounts")}</Link>{!current?<ReadState error={detail.error} retry={detail.refresh}/>:<>
 <Card><h2>{t("Account ")}{current.account.username}</h2><p>{t("Identifier ")}{current.account.id} · <Status>{current.account.status}</Status> {t(" · temporary lock ")}{current.account.lockedUntil??t("None")}</p><p>{t("Assigned roles: ")}{current.roles.map(r=>r.code).join(', ')||t("None")}{t(". Other-account effective permissions are not exposed by this API.")}</p>
 {has('USER_UPDATE')&&<form onSubmit={e=>form(e,data=>({path:`/users/${id}`,method:'PUT',body:{username:username(String(data.get('username')))},title:'Rename account',description:()=>t("Change the username for account {0}. The immutable account identifier is retained.", {0: id})}))}><label>{t("Username")}<Input name="username" required maxLength={80} defaultValue={current.account.username}/></label><Button type="submit">{t("Review username change")}</Button></form>}
 <section className="administration-security"><h3>{t("Account security and lifecycle")}</h3>
 {has('USER_STATUS_MANAGE')&&<Button onClick={()=>propose({path:`/users/${id}/status`,method:'PATCH',body:{status:current.account.status==='ACTIVE'?'INACTIVE':'ACTIVE'},title:current.account.status==='ACTIVE'?'Deactivate account':'Activate account',description:'Deactivation invalidates access and refresh sessions. The server protects the last active administrator.'})}>{current.account.status==='ACTIVE'?t("Deactivate account"):t("Activate account")}</Button>}
 {has('USER_UNLOCK')&&!self&&<Button onClick={()=>propose({path:`/users/${id}/unlock`,method:'POST',title:'Unlock account',description:'Clear the temporary login lock. Account lifecycle status remains authoritative.'})}>{t("Unlock account")}</Button>}
 {has('USER_PASSWORD_RESET')&&!self&&<form onSubmit={e=>form(e,data=>({path:`/users/${id}/reset-password`,method:'POST',body:{newPassword:password(String(data.get('newPassword')))},title:'Reset account password',passwordTarget:{id:id!,username:current.account.username},description:()=>t("Reset the password for {0} (account {1})? All sessions for this account will end. They must sign in again. Your administrator session and other accounts are unaffected.",{0:current.account.username,1:id})}))}><PasswordField label={t("New reset password")} name="newPassword" required minLength={12} autoComplete="new-password" guidance={passwordGuidance}/><p>{t("Review the exact account before confirming. A rejected reset does not end sessions or change access.")}</p><Button type="submit">{t("Review password reset")}</Button></form>}
 {self&&<p>{t("Use account security for your own password. Self role/warehouse changes and administrative unlock/reset are prohibited.")}</p>}</section></Card>
 {has('USER_ROLE_ASSIGN')&&<Card><h2>{t("Assigned roles")}</h2>{!allRoles.data?<p>{t("ROLE_READ is required to select named roles. ")}{Boolean(allRoles.error)&&adminError(allRoles.error)}</p>:<><CheckSet key={revision} label={t("Roles")} initial={current.roles.map(r=>r.id)} items={allRoles.data} selected={selectedRoles??current.roles.map(r=>r.id)} change={selectRoles} disabled={self} canChoose={r=>r.code!=='ADMIN'||user.roles.includes('ADMIN')}/><Button disabled={self} onClick={()=>propose({path:`/users/${id}/roles`,method:'PUT',body:{roleIds:ids(selectedRoles??current.roles.map(r=>r.id),200)},title:'Replace assigned roles',description:()=>assignmentReview(current.roles.map(r=>r.id),selectedRoles??current.roles.map(r=>r.id),allRoles.data??[])+t(" Replace every assigned role with the selected set. Effective authority is recomputed by the backend; last-administrator and delegation rules apply.")})}>{t("Save assigned roles")}</Button></>}</Card>}
 {has('WAREHOUSE_ACCESS_MANAGE')&&has('WAREHOUSE_ACCESS_GLOBAL')&&<WarehouseAssignments id={id!} revision={revision} self={self} propose={propose} onDirty={()=>{dirty.current=true}} canDiscover={has('WAREHOUSE_READ')}/>}
 </>}
 </>}
 </>}
 {command&&<Dialog title={t(command.title)} close={()=>{if(!busy)setCommand(null)}}><p>{typeof command.description === 'function' ? command.description() : t(command.description)}</p><p>{t("No automatic retry is performed. Review the authoritative result before another command if the response is uncertain.")}</p><div>{command.passwordTarget&&<label className="catalog-check"><input type="checkbox" data-view-only checked={resetConfirmed} disabled={busy} onChange={e=>setResetConfirmed(e.target.checked)}/>{t("I confirm resetting the password for {0} (account {1}).",{0:command.passwordTarget.username,1:command.passwordTarget.id})}</label>}</div><div className="pagination"><Button autoFocus disabled={busy} onClick={()=>setCommand(null)}>{t("Cancel")}</Button><Button disabled={busy||Boolean(command.passwordTarget&&!resetConfirmed)} onClick={()=>void execute()}>{busy?t("Applying change…"):command.passwordTarget?t("Confirm password reset"):t("Confirm administrative change")}</Button></div></Dialog>}
 </section>
}
