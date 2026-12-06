import { useEffect,useState } from 'react';
import { demoText as d } from '../strings';
export type DemoInfo={simulator:boolean;model:string;confirmation:string};
export function useDemoInfo(){const [info,set]=useState<DemoInfo>();useEffect(()=>{void fetch('/api/demo').then(r=>r.ok?r.json():undefined).then(set).catch(()=>{});},[]);return info;}
export async function demoPost(path:string,body:unknown={}){const r=await fetch(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const b=await r.json();if(!r.ok)throw new Error(b.error?.message??'HTTP '+r.status);return b;}
export function DemoMode(){const info=useDemoInfo();const [note,setNote]=useState('');if(!info?.simulator)return null;
 // Every mock stays named on screen (the simulator, a scripted agent, a test confirm button); a real passkey folds into the controls.
 const demoButton=info.confirmation==='demo-button';
 return <aside className="demo-mode"><p><b>{d.simulator}</b> · {info.model==='fixture'?d.fixture:d.live}{demoButton&&<> · {d.confirmation}</>}</p>
 <details><summary>{d.controls}</summary>{!demoButton&&<p>{d.passkey}</p>}<p>{d.controlsNote}</p>{(['ok','drop','drop_no_callback'] as const).map(o=><button className="q-button" data-tone="quiet" key={o} onClick={()=>void demoPost('/api/demo/next',{outcome:o}).then(()=>setNote(d.selected[o])).catch(e=>setNote(e.message))}>{d.outcomes[o]}</button>)}<p role="status">{note}</p></details></aside>;
}
