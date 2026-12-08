import { workspaceAdmin, roleLabel } from '../lib/workspace-role';
'use client';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {ArrowRight,Camera,CheckCircle2} from 'lucide-react';
import {request} from '../lib/request';
import {session} from '../main';
import '../tender-profile.css';

type ProfileUser={
 id:number;name:string;username:string;job_title:string;email?:string;contact_number?:string;
 role:string;has_avatar?:boolean;avatar_version?:number;preferred_homepage?:string;
 homepage?:string;must_change_password?:boolean;
};
type Fields={name:string;username:string;job_title:string;email:string;contact_number:string;homepage:string};
const fields=(user:ProfileUser):Fields=>({
 name:user.name||'',username:user.username||'',job_title:user.job_title||'',
 email:user.email||'',contact_number:user.contact_number||'',homepage:user.preferred_homepage||'auto'
});
const initials=(name:string)=>name.trim().split(/\s+/).filter(Boolean).filter((_,index,all)=>index===0||index===all.length-1).map(part=>part[0]).join('').toUpperCase()||'?';

function PasswordField({label,value,onChange,current=false}:{
 label:string;value:string;onChange:(value:string)=>void;current?:boolean;
}){
 const [visible,setVisible]=useState(false);
 useEffect(()=>{if(!value)setVisible(false);},[value]);
 return <label>{label}<span className="password-field">
  <input type={visible?'text':'password'} autoComplete={current?'current-password':'new-password'}
   minLength={current?undefined:8} maxLength={256} value={value} onChange={event=>onChange(event.target.value)}/>
  <button type="button" className="key-toggle" aria-pressed={visible} aria-label={`${visible?'Hide':'Show'} ${label.toLowerCase()}`}
   onClick={()=>setVisible(!visible)}>{visible?'Hide':'Show'}</button>
 </span></label>;
}

type ProfileTeam={id:number;name:string;members:{id:number;name:string;username:string;is_active:boolean}[]};

function ProfileTeams({user}:{user:ProfileUser}){
 const [teams,setTeams]=useState<ProfileTeam[]|null>(null);
 const [error,setError]=useState('');
 useEffect(()=>{
  const controller=new AbortController();
  async function load(){
   try {
    const response=await request('/api/teams',{signal:controller.signal});
    if(!response.ok)throw new Error();
    const result=await response.json();
    if(!controller.signal.aborted)setTeams(result.teams);
   } catch {if(!controller.signal.aborted)setError('Could not load team membership. Reopen your profile to try again.');}
  }
  void load();
  return ()=>controller.abort();
 },[user.id]);
 return <section className="panel profile-panel profile-team-panel">
  <h2>{workspaceAdmin(user.role)?'Teams overview':'My team'}</h2>
  <div className="profile-team-list">
   {error?<p role="alert">{error}</p>:teams===null?<p role="status">Loading teams…</p>:teams.length?teams.map(team=>
    <article className="team-card" key={team.id}><h3>{team.name}</h3><p>{team.members.filter(member=>member.is_active).length} active members</p>
     <ul className="member-list">{team.members.length?team.members.map(member=>
      <li key={member.id}><strong>{member.name}{member.id===user.id?' (you)':''}</strong><span>{member.username}{member.is_active?'':' · Inactive'}</span></li>
     ):<li>No members yet</li>}</ul>
    </article>
   ):<p className="helper-text">You are not currently assigned to a team. Your administrator can update your membership.</p>}
  </div>
 </section>;
}

export default function TenderProfile({user,onUpdated,onDirtyChange}:{
 user:ProfileUser;onUpdated:(user:ProfileUser)=>void;onDirtyChange:(dirty:boolean)=>void;
}){
 const baseline=useRef(JSON.stringify(fields(user)));
 const [form,setForm]=useState<Fields>(()=>fields(user));
 const [currentPassword,setCurrentPassword]=useState('');
 const [newPassword,setNewPassword]=useState('');
 const [confirmPassword,setConfirmPassword]=useState('');
 const [photoData,setPhotoData]=useState<string|null>(null);
 const [removePhoto,setRemovePhoto]=useState(false);
 const [reading,setReading]=useState(false);
 const [saving,setSaving]=useState(false);
 const [error,setError]=useState('');
 const [success,setSuccess]=useState('');
 const photoInput=useRef<HTMLInputElement>(null);
 const dirty=JSON.stringify(form)!==baseline.current||!!(currentPassword||newPassword||confirmPassword||photoData||removePhoto);
 useEffect(()=>{onDirtyChange(dirty||reading||saving);},[dirty,reading,saving,onDirtyChange]);
 const dirtyChangeRef=useRef(onDirtyChange);dirtyChangeRef.current=onDirtyChange;
 useEffect(()=>()=>dirtyChangeRef.current(false),[]);
 useEffect(()=>{
  const guard=(event:BeforeUnloadEvent)=>{
   if(dirty||reading||saving){event.preventDefault();event.returnValue='';}
  };
  window.addEventListener('beforeunload',guard);
  return()=>{window.removeEventListener('beforeunload',guard);};
 },[dirty,reading,saving]);
 const change=(key:keyof Fields,value:string)=>{setForm(previous=>({...previous,[key]:value}));setSuccess('');};
 function choosePhoto(file?:File){
  if(!file)return;
  setSuccess('');setError('');
  if(!['image/jpeg','image/png','image/webp','image/gif','image/bmp'].includes(file.type)){
   setError('Choose a JPG, PNG, WebP, GIF or BMP profile photo.');return;
  }
  if(!file.size||file.size>8*1024*1024){setError('Choose a photo smaller than 8 MB.');return;}
  const reader=new FileReader();setReading(true);
  reader.onload=()=>{setPhotoData(String(reader.result||''));setRemovePhoto(false);setReading(false);};
  reader.onerror=()=>{setReading(false);setError('Could not read that image. Choose another photo.');};
  reader.readAsDataURL(file);
 }
 async function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(saving||reading)return;
  setError('');setSuccess('');
  if(newPassword!==confirmPassword){setError('The new passwords do not match.');return;}
  setSaving(true);
  try{
   const payload:Record<string,unknown>={...form,current_password:currentPassword,password:newPassword};
   if(photoData)payload.photo_data_url=photoData;
   else if(removePhoto)payload.remove_photo=true;
   const response=await request('/api/auth/profile',{
    method:'PATCH',headers:{'Content-Type':'application/json','X-ConEst-Request':'1','X-CSRF-Token':session.csrf},
    body:JSON.stringify(payload)
   });
   if(response.status===401){location.replace('/?return=tenders');return;}
   const result=await response.json();
   if(!response.ok||!result.success)throw Error(result.error||'Could not save profile.');
   // Profile updates rotate the session on the server. Keep CSRF in sync so
   // Opportunity and Tender actions continue to work without a reload.
   session.user=result.user;session.csrf=result.csrf_token;
   const updated=fields(result.user);baseline.current=JSON.stringify(updated);setForm(updated);
   setCurrentPassword('');setNewPassword('');setConfirmPassword('');
   setPhotoData(null);setRemovePhoto(false);
   if(photoInput.current)photoInput.current.value='';
   onUpdated(result.user);onDirtyChange(false);
   setSuccess('Profile saved. Your Tender workspace stays open.');
  }catch(e){setError((e as Error).message||'Unable to confirm the save. Check your profile before trying again.');}
  finally{setSaving(false);}
 }
 const photo=photoData||(!removePhoto&&user.has_avatar?`/api/auth/profile/photo?v=${Number(user.avatar_version||0)}`:'');
 return <section id="profile-view" className="tender-profile" aria-label="My Profile">
  {user.role==='admin'&&!user.must_change_password&&<section className="panel profile-admin tender-profile-admin" aria-labelledby="tender-admin-title">
   <h2 id="tender-admin-title">Administration</h2>
   <div className="profile-admin-links"><a href="/?workspace=tenders#/users"><span><strong>Manage Users</strong><small>Manage accounts, roles and teams.</small></span><ArrowRight size={16}/></a>
   <a href="/?workspace=tenders#/settings"><span><strong>App Settings</strong><small>Manage estimate defaults and backups.</small></span><ArrowRight size={16}/></a></div>
  </section>}
  <section className="panel profile-panel tender-profile-panel" aria-labelledby="profile-account-title">
   <h2 id="profile-account-title">Your account</h2>
   <form className="profile-form" onSubmit={save}>
    <div className="profile-photo-area">
     <button type="button" className="profile-photo-ring tender-profile-photo" aria-label="Upload or change profile photo"
      disabled={saving||reading} onClick={()=>photoInput.current?.click()}>
      <span className="profile-photo-preview">{photo?<img src={photo} alt=""/>:<span className="avatar-initials">{initials(form.name||form.username)}</span>}</span>
      <span className="profile-photo-change" aria-hidden="true"><Camera size={14}/></span>
     </button>
     <div className="profile-photo-actions">
      <button type="button" className="secondary-btn" disabled={saving||reading} onClick={()=>photoInput.current?.click()}>Change Photo</button>
      <button type="button" className="secondary-btn" disabled={saving||reading||!photo} onClick={()=>{setPhotoData(null);setRemovePhoto(true);setSuccess('');}}>Use initials</button>
     </div>
     <input ref={photoInput} type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/bmp" aria-label="Choose a profile photo" hidden onChange={e=>{choosePhoto(e.target.files?.[0]);e.target.value='';}}/>
     {reading&&<span className="helper-text" role="status">Preparing photo preview…</span>}
    </div>
    <div className="profile-fields tender-profile-grid">
     <label>Name<input required maxLength={120} autoComplete="name" value={form.name} onChange={e=>change('name',e.target.value)}/></label>
     <label>Username<input required minLength={3} maxLength={64} pattern="[A-Za-z0-9_.\-]+" autoComplete="username" value={form.username} onChange={e=>change('username',e.target.value)}/></label>
     <label>Job title<input maxLength={120} autoComplete="organization-title" value={form.job_title} onChange={e=>change('job_title',e.target.value)}/></label>
     <label><span>Email <small className="optional-label">(optional)</small></span><input type="email" maxLength={254} autoComplete="email" value={form.email} onChange={e=>change('email',e.target.value)}/></label>
     <label><span>Contact no. <small className="optional-label">(optional)</small></span><input type="tel" placeholder="e.g. +61 4xx xxx xxx" maxLength={50} autoComplete="tel" value={form.contact_number} onChange={e=>change('contact_number',e.target.value)}/></label>
     <label>Role<input readOnly disabled value={roleLabel(user.role)}/></label>
     <label>My homepage<select value={form.homepage} onChange={e=>change('homepage',e.target.value)}><option value="auto">Use role / team default</option><option value="estimator">Estimator</option><option value="tenders">Tenders</option></select><small className="helper-text">Currently opens {user.homepage==='tenders'?'Tenders':'Estimator'}. Changes apply the next time you sign in.</small></label>
    </div>
    <fieldset className="profile-security"><legend>Password &amp; Security</legend>
     <div className="profile-fields">
      <PasswordField label="Current password" current value={currentPassword} onChange={value=>{setCurrentPassword(value);setSuccess('');}}/>
      <PasswordField label="New password" value={newPassword} onChange={value=>{setNewPassword(value);setSuccess('');}}/>
      <PasswordField label="Confirm new password" value={confirmPassword} onChange={value=>{setConfirmPassword(value);setSuccess('');}}/>
     </div>
     <p className="helper-text">Enter your current password when changing your username or password. Password changes sign out your other sessions.</p>
    </fieldset>
    {error&&<div className="tender-profile-error" role="alert">{error}</div>}
    {success&&<div className="tender-profile-success" role="status"><CheckCircle2 size={17}/>{success}</div>}
    <div className="profile-actions"><button className="primary-btn" type="submit" disabled={saving||reading}>{saving?'Saving…':'Save profile'}</button></div>
   </form>
  </section>
  {!user.must_change_password&&<ProfileTeams user={user}/>}
 </section>;
}
