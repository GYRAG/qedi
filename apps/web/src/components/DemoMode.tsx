import { useEffect,useState } from 'react';
import { demoText as d } from '../strings';
export type DemoInfo={simulator:boolean;model:string;confirmation:string};
export function useDemoInfo(){const [info,set]=useState<DemoInfo>();useEffect(()=>{void fetch('/api/demo').then(r=>r.ok?r.json():undefined).then(set).catch(()=>{});},[]);return info;}
export async function demoPost(path:string,body:unknown={}){const r=await fetch(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const b=await r.json();if(!r.ok)throw new Error(b.error?.message??'HTTP '+r.status);return b;}
export function DemoMode(){const info=useDemoInfo();const [note,setNote]=useState('');if(!info?.simulator)return null;
 return <aside className="demo-mode"><b>{d.simulator}</b><span>{info.model==='fixture'?d.fixture:d.live}</span><span>{info.confirmation==='demo-button'?d.confirmation:d.passkey}</span>
 <details><summary>{d.controls}</summary><p>{d.controlsNote}</p>{(['ok','drop','drop_no_callback'] as const).map(o=><button className="q-button" data-tone="quiet" key={o} onClick={()=>void demoPost('/api/demo/next',{outcome:o}).then(()=>setNote(d.selected[o])).catch(e=>setNote(e.message))}>{d.outcomes[o]}</button>)}<p role="status">{note}</p></details></aside>;
}
