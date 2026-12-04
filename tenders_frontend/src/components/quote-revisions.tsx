import {useState} from 'react';
import {CalendarDays, FilePenLine} from 'lucide-react';
import {opportunityDate, type RevisionBuilder} from '../lib/opportunity-types';
import './quote-revisions.css';

type Change = {submissionIds:string[]; enabled:boolean; due?:string; value?:number};
type Props = {error:string; builders:RevisionBuilder[]; editable:boolean; busy:boolean; save:(change:Change)=>Promise<boolean>};
const currency = new Intl.NumberFormat('en-AU', {style:'currency', currency:'AUD'});

export function QuoteRevisions({error,builders,editable,busy,save}:Props) {
  const [editing,setEditing] = useState(false);
  const [ids,setIds] = useState<string[]>([]);
  const [due,setDue] = useState('');
  const [price,setPrice] = useState('');
  const active = builders.filter(b=>b.quoteRevision);
  const completed = active.filter(b=>b.quoteRevision?.value!=null).length;
  const all = builders.length>0 && ids.length===builders.length;
  function open() {
    const initial = active.length===1?active[0]:builders.length===1?builders[0]:undefined;
    setIds(initial?[initial.id]:[]);
    setDue(initial?.quoteRevision?.due??'');
    setPrice('');
    setEditing(true);
  }
  async function submit(enabled:boolean) {
    const change:Change = {submissionIds:ids,enabled};
    if(enabled) {
      change.due=due;
      if(price.trim())change.value=Number(price);
    }
    if(await save(change))setEditing(false);
  }
  return <section className="qr-panel" aria-label="Builder quote revisions">
    <header className="qr-heading"><div><FilePenLine size={18} aria-hidden="true"/><strong>Quote revisions</strong>
      <span className={'qr-status'+(active.length && completed===active.length?' qr-complete':active.length?' qr-on':'')}>{active.length ? completed===active.length?'Completed':completed ? completed+' of '+active.length+' completed':'Pending' : 'Off'}</span></div>
      {editable&&!editing&&<button type="button" className="secondary-btn" disabled={busy||!builders.length} onClick={open}>{active.length?'Manage revisions':'Add revision'}</button>}
    </header>
    {!!active.length&&<div className="qr-list"><table><thead><tr><th>Builder</th><th>Revision due</th><th>Revised price</th></tr></thead>
      <tbody>{active.map(({id,builder,quoteRevision:r})=><tr key={id}><th scope="row">{builder}</th><td>{opportunityDate(r!.due)}</td>
        <td>{r!.value==null?<span className="qr-muted">Pending</span>:<span className="qr-status qr-complete">{currency.format(r!.value)} · Completed</span>}</td></tr>)}</tbody></table></div>}
    {editing&&<form className="qr-form" onSubmit={e=>{e.preventDefault();void submit(true)}}>
      {error&&<p role="alert" className="error-banner">{error}</p>}
      <fieldset disabled={busy}><legend>Builders</legend>
        <div className="qr-tools"><span>{ids.length} selected</span><button className="text-btn" type="button" onClick={()=>setIds(all?[]:builders.map(b=>b.id))}>{all?'Clear selection':'Select all'}</button></div>
        <div className="qr-options">{builders.map(b=><label key={b.id}><input type="checkbox" checked={ids.includes(b.id)}
          onChange={e=>setIds(e.target.checked?[...ids,b.id]:ids.filter(id=>id!==b.id))}/>{b.builder}</label>)}</div>
      </fieldset>
      <div className="qr-fields"><label><span><CalendarDays size={14}/>Revision deadline</span><input required type="date" value={due} onChange={e=>setDue(e.target.value)}/></label>
        <label><span>Revised price (AUD) <small>Optional</small></span><input type="number" min="0" step="0.01" placeholder="Leave blank to keep current price" value={price} onChange={e=>setPrice(e.target.value)}/></label></div>
      <footer>{active.some(b=>ids.includes(b.id))&&<button type="button" className="text-btn" disabled={busy} onClick={()=>void submit(false)}>Turn off selected</button>}
        <button type="button" className="secondary-btn qr-cancel" disabled={busy} onClick={()=>setEditing(false)}>Cancel</button>
        <button className="primary-btn" disabled={busy||!ids.length}>{busy?'Saving…':'Save revision'}</button></footer>
    </form>}
  </section>;
}
