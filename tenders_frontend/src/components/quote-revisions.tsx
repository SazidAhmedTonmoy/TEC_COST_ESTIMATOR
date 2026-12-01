import {useState} from 'react';
import {opportunityDate, type RevisionBuilder} from '../lib/opportunity-types';

type Change = {submissionId:string; enabled:boolean; due?:string; value?:number};
type Props = {error:string; builders:RevisionBuilder[]; editable:boolean; busy:boolean; save:(change:Change)=>Promise<boolean>};
const currency = new Intl.NumberFormat('en-AU', {style:'currency', currency:'AUD'});

export function QuoteRevisions({error,builders, editable, busy, save}:Props) {
  const [editing,setEditing] = useState(false);
  const [sid,setSid] = useState('');
  const [due,setDue] = useState('');
  const [price,setPrice] = useState('');
  const active = builders.filter(b=>b.quoteRevision);
  function choose(id:string) {
    const revision = builders.find(b=>b.id===id)?.quoteRevision;
    setSid(id); setDue(revision?.due??''); setPrice(revision?String(revision.value):'');
  }
  return <section aria-label="Builder quote revisions">
    <div className="op-docs-detail-row"><span>Quote revision</span>
      {editable?<button type="button" className="secondary-btn" disabled={busy||!builders.length} aria-expanded={editing}
        onClick={()=>{choose(active[0]?.id??builders[0]?.id??'');setEditing(!editing)}}>
        Revision {active.length?'on':'off'} · {editing?'Cancel':active.length?'Manage':'Add revision'}
      </button>:<strong>{active.length?'On':'Off'}</strong>}
    </div>
    {active.map(b=><p key={b.id}><b>{b.builder}</b> · Due {opportunityDate(b.quoteRevision!.due)} · {currency.format(b.quoteRevision!.value)}</p>)}
    {editing&&<form className="op-quote-summary" onSubmit={async e=>{
      e.preventDefault();
      if(await save({submissionId:sid,enabled:true,due,value:Number(price)}))setEditing(false);
    }}>
      {error&&<p role="alert" className="error-banner">{error}</p>}
      <div className="form-two"><label>Builder<select required value={sid} onChange={e=>choose(e.target.value)}>
        {builders.map(b=><option key={b.id} value={b.id}>{b.builder}</option>)}
      </select></label>
      <label>Revision deadline<input required type="date" value={due} onChange={e=>setDue(e.target.value)}/></label>
      <label>Revised quote price (AUD)<input required type="number" min="0" step="0.01" value={price} onChange={e=>setPrice(e.target.value)}/></label></div>
      <div className="op-detail-actions"><button className="primary-btn" disabled={busy}>Save revision</button>
      {active.some(b=>b.id===sid)&&<button type="button" className="secondary-btn" disabled={busy}
        onClick={async()=>{if(await save({submissionId:sid,enabled:false}))setEditing(false)}}>Turn off for this builder</button>}</div>
    </form>}
  </section>;
}
