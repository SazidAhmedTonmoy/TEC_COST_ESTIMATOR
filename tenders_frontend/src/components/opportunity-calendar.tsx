import {useEffect,useMemo,useRef,useState} from 'react';
import type {CSSProperties} from 'react';
import {CalendarDays,CalendarRange,RefreshCw,Clock} from 'lucide-react';
import {apiFetch} from '../main';
import {calendarTeamAppearance,teamCalendarColor,calendarTeamPalette} from '../lib/calendar-team-colors';
import {CalendarMonthToolbar,MonthCalendar,CalendarEventButton,type MonthCalendarEvent} from './calendar-month';

type CalendarOpportunity={id:string;eventId?:string;revisionDeadline?:boolean;project:string;due:string;region:string;builders:string[];quoted:boolean;documentsAvailable:boolean;assignedTeamIds:number[]};
type CalendarResponse={month:string;items:CalendarOpportunity[];total:number;quoted:number;teams:{id:number;name:string}[]};
const revisionAccent='#d946a8';
function revisionStatus(event:CalendarOpportunity) {
  return event.quoted?'Revision completed':'Revision due';
}
const label=(date:string)=>new Date(date+'T12:00:00').toLocaleDateString('en-AU',{weekday:'short',day:'numeric',month:'short',year:'numeric'});
const sydDate=()=>{const parts=new Intl.DateTimeFormat('en-AU',{timeZone:'Australia/Sydney',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());const get=(key:string)=>parts.find(p=>p.type===key)?.value||'';return `${get('year')}-${get('month')}-${get('day')}`};
const plusDate=(iso:string,n:number)=>{const d=new Date(iso+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)};
const mondayOf=(date:string)=>plusDate(date,-((new Date(date+'T12:00:00Z').getUTCDay()+6)%7));
const monthsInRange=(first:string,last:string)=>{const result:string[]=[];let cursor=first.slice(0,7);while(cursor<=last.slice(0,7)&&result.length<3){result.push(cursor);const d=new Date(cursor+'-01T12:00:00Z');d.setUTCMonth(d.getUTCMonth()+1);cursor=d.toISOString().slice(0,7)}return result};

export function ApprovedOpportunityCalendar({month,setMonth,onOpen}:{month:string;setMonth:(month:string)=>void;onOpen:(id:string)=>void}){
  const [data,setData]=useState<CalendarResponse|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[day,setDay]=useState('');
  const [displayMode,setDisplayMode]=useState<'month'|'week'|'agenda'>('month'),[agendaDays,setAgendaDays]=useState<7|30>(7);
  const today=sydDate();
  const [weekDate,setWeekDate]=useState(today);
  const agendaRef=useRef<HTMLElement>(null);
  function selectDate(date:string){setDay(date);requestAnimationFrame(()=>agendaRef.current?.scrollIntoView({behavior:'smooth',block:'start'}))}
  const [year,part]=month.split('-').map(Number);
  const weekStart=mondayOf(weekDate),weekEnd=plusDate(weekStart,6);
  const first=displayMode==='week'?weekStart:displayMode==='agenda'?today:month+'-01';
  const end=displayMode==='week'?weekEnd:displayMode==='agenda'?plusDate(today,agendaDays-1):new Date(Date.UTC(year,part,0)).toISOString().slice(0,10);
  function chooseWeek(date:string){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return;
    setWeekDate(date);setMonth(date.slice(0,7));setDay('');
  }
  function openWeek(){
    const anchor=day||([weekDate,today].find(date=>date.startsWith(month))??month+'-01');
    chooseWeek(anchor);setDisplayMode('week');
  }
  useEffect(()=>{
    const controller=new AbortController();
    setLoading(true);setError('');setData(null);
    setDay(current=>current>=first&&current<=end?current:'');
    Promise.all(monthsInRange(first,end).map(async month=>{
      const response=await apiFetch('opportunities/calendar?'+new URLSearchParams({month}),{signal:controller.signal});
      const result=await response.json();
      if(!response.ok)throw Error(result.error||'Calendar unavailable');
      return result as CalendarResponse;
    })).then(months=>{
      if(controller.signal.aborted)return;
      const items=months.flatMap(result=>result.items).filter(item=>item.due>=first&&item.due<=end)
        .sort((a,b)=>a.due.localeCompare(b.due)||a.project.localeCompare(b.project));
      setData({...months[0],items});
    }).catch(error=>{if(!controller.signal.aborted)setError((error as Error).message)})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false)});
    return()=>controller.abort();
  },[first,end]);
  const rows=useMemo(()=>data?.items||[],[data]);
  const teams=useMemo(()=>data?.teams||[],[data]);
  const palette=useMemo(()=>calendarTeamPalette(teams),[teams]);
  const needsQuoteTeams=useMemo(()=>{
    const used=new Set(rows.filter(item=>!item.quoted&&!item.revisionDeadline).map(item=>calendarTeamAppearance(item.assignedTeamIds,teams,palette).key));
    const present=teams.filter(team=>used.has(String(team.id))).map(team=>({key:String(team.id),name:team.name,color:teamCalendarColor(team.id,palette)}));
    if(used.has('unassigned'))present.push({key:'unassigned',name:'Unassigned',color:teamCalendarColor(null,palette)});
    return present;
  },[rows,teams,palette]);
  function needsQuoteAppearance(event:CalendarOpportunity){
    const appearance=calendarTeamAppearance(event.assignedTeamIds,teams,palette);
    const color=appearance.color;
    const style={
      '--team-calendar-bg':color.lightBg,'--team-calendar-fg':color.lightFg,
      '--team-calendar-dark-bg':color.darkBg,'--team-calendar-dark-fg':color.darkFg,
      '--team-calendar-accent':color.accent,
    } as CSSProperties;
    return {...appearance,style};
  }
  const byDay=useMemo(()=>{
    const map=new Map<string,CalendarOpportunity[]>();
    for(const item of rows){if(!map.has(item.due))map.set(item.due,[]);map.get(item.due)!.push(item)}
    return map;
  },[rows]);
  function shift(n:number){const date=new Date(Date.UTC(year,part-1+n,1));setMonth(date.toISOString().slice(0,7))}
  const agenda=day?byDay.get(day)||[]:rows;
  const agendaGroups=rows.reduce<Record<string,CalendarOpportunity[]>>((groups,item)=>{(groups[item.due]??=[]).push(item);return groups},{})
  const dueInDays=(date:string)=>Math.round((Date.parse(date+'T12:00:00Z')-Date.parse(today+'T12:00:00Z'))/86400000);
  const previewEvent=(event:CalendarOpportunity):MonthCalendarEvent=>{
      const appearance=calendarTeamAppearance(event.assignedTeamIds,teams,palette);
      return {id:event.eventId??event.id,date:event.due,title:event.revisionDeadline?'Quote revision · '+event.project:event.project,kind:event.revisionDeadline?revisionStatus(event):event.quoted?'Approved · Quoted / linked':'Approved · Needs quote',
        accent:event.quoted?'#18a785':event.revisionDeadline?revisionAccent:appearance.color.accent,documentsAvailable:event.documentsAvailable,actionLabel:'Open opportunity',onOpen:()=>onOpen(event.id),
        details:[{label:'Closing date',value:label(event.due)},{label:'Builders',value:event.builders.join('\n')||'Not specified'},
          {label:'Assigned team',value:appearance.label},{label:'Region',value:event.region||'Not recorded'},
          {label:'Quote status',value:event.revisionDeadline?revisionStatus(event):event.quoted?'Quoted / linked':'Needs quote'},
          {label:'Documents',value:event.documentsAvailable?'Available':'Not available'}]};
    };
  return <section className="approved-calendar" aria-label="Approved opportunity deadlines">
    <div className="calendar-display-switch" role="group" aria-label="Approved opportunity calendar layout">
      <button type="button" className="secondary-btn" aria-pressed={displayMode==='month'} onClick={()=>setDisplayMode('month')}><CalendarDays size={16}/>Month</button>
      <button type="button" className="secondary-btn" aria-pressed={displayMode==='week'} onClick={openWeek}><CalendarRange size={16}/>Week</button>
      <button type="button" className="secondary-btn" aria-pressed={displayMode==='agenda'} onClick={()=>setDisplayMode('agenda')}><Clock size={16}/>Agenda</button>
      {displayMode==='agenda'&&<div className="agenda-range" role="group" aria-label="Agenda timeframe"><button className="secondary-btn" aria-pressed={agendaDays===7} onClick={()=>setAgendaDays(7)}>Next 7 days</button><button className="secondary-btn" aria-pressed={agendaDays===30} onClick={()=>setAgendaDays(30)}>Next 30 days</button></div>}
    </div>
    {displayMode==='month'&&<CalendarMonthToolbar month={month} monthLabel="Choose opportunity month" onPrevious={()=>shift(-1)} onNext={()=>shift(1)} onToday={()=>{setMonth(today.slice(0,7));selectDate(today)}} onMonthChange={setMonth}/>}
    {displayMode==='week'&&<div className="flow-calendar-toolbar">
      <div className="flow-calendar-nav" role="group" aria-label="Week navigation">
        <button type="button" onClick={()=>chooseWeek(today)}>Today</button>
        <button type="button" aria-label="Previous week" onClick={()=>chooseWeek(plusDate(weekDate,-7))}>Back</button>
        <button type="button" aria-label="Next week" onClick={()=>chooseWeek(plusDate(weekDate,7))}>Next</button>
      </div>
      <h2>{label(weekStart)} – {label(weekEnd)}</h2>
      <div className="flow-calendar-tools"><input type="date" aria-label="Choose a date in the week" value={weekDate} onChange={event=>chooseWeek(event.target.value)}/></div>
    </div>}
    <div className="calendar-legend team-calendar-legend" aria-label="Calendar team colours">
      {needsQuoteTeams.map(team=><span key={team.key} title={'Needs quote · '+team.name}><i className="legend-dot" style={{background:team.color.accent}}/>Needs quote · {team.name}</span>)}
      <span><i className="legend-dot" style={{background:'#18a785'}}/>Quoted / linked · Completed revision</span>
      <span><i className="legend-dot" style={{background:revisionAccent}}/>Revision due</span>
      <span>{rows.length} approved deadlines {displayMode==='month'?'this month':displayMode==='week'?'this week':`in the next ${agendaDays} days`}</span>
    </div>
    <div className="calendar-summary"><div><span>Approved deadlines</span><strong>{rows.length}</strong></div><div><span>Need to quote</span><strong>{rows.filter(item=>!item.quoted).length}</strong></div><div><span>Already quoted</span><strong>{rows.filter(item=>item.quoted).length}</strong></div><div><span>Builders represented</span><strong>{new Set(rows.flatMap(item=>item.builders)).size}</strong></div></div>
    {error&&<div role="alert" className="error-banner">{error}</div>}
    {loading&&<p role="status" className="calendar-help"><RefreshCw size={15}/> Loading approved opportunities…</p>}
    {displayMode!=='agenda'&&<><MonthCalendar month={month} showAllEvents weekStart={displayMode==='week'?weekStart:undefined} today={today} selectedDay={day} onSelectDate={selectDate} label="Approved opportunity deadline calendar" events={rows.map(previewEvent)}/>
    <section ref={agendaRef} className="panel agenda" aria-live="polite"><div className="panel-heading"><h2>{day?label(day):'Approved deadline agenda'}</h2>{day&&<button className="text-btn" onClick={()=>setDay('')}>Show full {displayMode}</button>}</div>{agenda.map(item=>{
      const appearance=item.quoted||item.revisionDeadline?null:needsQuoteAppearance(item);
      return <CalendarEventButton key={item.eventId??item.id} event={previewEvent(item)} className="agenda-row"><div className="agenda-date">{label(item.due)}</div><span className={'calendar-quote-state '+(item.quoted?'is-quoted':item.revisionDeadline?'is-revision':'needs-quote team-coded')} style={appearance?.style}>{item.revisionDeadline?revisionStatus(item):item.quoted?'Quoted':'Need quote · '+appearance?.label}</span><button className="project-name" onClick={()=>onOpen(item.id)}>{item.project}<span className="sub-line">{item.builders.join(' · ')||'Builder not specified'} · {item.region}</span></button></CalendarEventButton>;
    })}{!loading&&!error&&!agenda.length&&<div className="empty-state"><CalendarDays/><h3>{day?'No deadlines on this date':'No approved opportunities for this period'}</h3><p>{day?`Select another date or show the full ${displayMode}.`:'Choose another period or switch to the Chase-up calendar.'}</p></div>}</section></>}
    {displayMode==='agenda'&&<section className="panel opportunity-rolling-agenda" aria-label={`Approved deadlines in the next ${agendaDays} days`}>
      <div className="panel-heading"><div><h2>Upcoming approved deadlines</h2><p>{label(today)} – {label(end)} · {rows.length} opportunities</p></div></div>
      {Object.entries(agendaGroups).sort(([a],[b])=>a.localeCompare(b)).map(([date,items])=><div key={date} className="calendar-agenda-day"><h3>{label(date)} <span className={'agenda-urgency '+(dueInDays(date)<=3?'urgent':dueInDays(date)<=7?'soon':'upcoming')}>{dueInDays(date)===0?'Due today':dueInDays(date)===1?'Due tomorrow':`In ${dueInDays(date)} days`}</span><small>{items.length} project{items.length===1?'':'s'}</small></h3>{items.map(item=>{const appearance=item.quoted||item.revisionDeadline?null:needsQuoteAppearance(item);return <CalendarEventButton key={item.eventId??item.id} event={previewEvent(item)} className="calendar-agenda-entry"><span className={'calendar-quote-state '+(item.quoted?'is-quoted':item.revisionDeadline?'is-revision':'needs-quote team-coded')} style={appearance?.style}>{item.revisionDeadline?revisionStatus(item):item.quoted?'Quoted / linked':'Need quote · '+appearance?.label}</span><div><b>{item.project}</b><small>{item.builders.join(' · ')||'Builder not specified'} · {item.region}</small></div><button className="secondary-btn" onClick={()=>onOpen(item.id)}>Open opportunity</button></CalendarEventButton>})}</div>)}
      {!loading&&!error&&rows.length===0&&<div className="empty-state"><CalendarDays/><h3>No approved deadlines coming up</h3><p>Choose 30 days or return to the month calendar.</p></div>}
    </section>}
  </section>;
}
