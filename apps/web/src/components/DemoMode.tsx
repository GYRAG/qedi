import { useEffect,useState } from 'react';
import { demoText as d } from '../strings';
export type DemoInfo={simulator:boolean;model:string;confirmation:string};
export function useDemoInfo(){const [info,set]=useState<DemoInfo>();useEffect(()=>{void fetch('/api/demo').then(r=>r.ok?r.json():undefined).then(set).catch(()=>{});},[]);return info;}
export async function demoPost(path:string,body:unknown={}){const r=await fetch(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const b=await r.json();if(!r.ok)throw new Error(b.error?.message??'HTTP '+r.status);return b;}

type Outcome = "ok" | "drop" | "drop_no_callback";
export function DemoControls({ info, selected, busy = false, error, onSelect }: {
  info: DemoInfo; selected?: Outcome; busy?: boolean; error?: string; onSelect: (outcome: Outcome) => void;
}) {
  return <aside className="demo-mode" aria-label={d.simulator}>
    <div className="demo-label"><span className="demo-dot" aria-hidden="true" /><b>{d.simulator}</b><span>{d.noMoney}</span></div>
    <details className="demo-settings">
      <summary>{d.controls}<span className="disclosure-plus" aria-hidden="true">+</span></summary>
      <div className="demo-settings-body">
        <p>{d.controlsNote}</p>
        <div className="demo-scenarios" role="group" aria-label={d.choose}>
          {(["ok", "drop", "drop_no_callback"] as const).map((outcome, index) =>
            <button key={outcome} type="button" aria-pressed={selected === outcome} disabled={busy} onClick={() => onSelect(outcome)}>
              <span className="scenario-index" aria-hidden="true">{selected === outcome ? "✓" : "0" + (index + 1)}</span>
              {d.outcomes[outcome]}
            </button>)}
        </div>
        <p className="scenario-explanation" role="status">{busy ? d.saving : error || (selected ? d.selected[selected] : d.choose)}</p>
        <div className="demo-facts"><p>{info.model === "fixture" ? d.fixture : d.live}</p><p>{info.confirmation === "demo-button" ? d.confirmation : d.passkey}</p></div>
      </div>
    </details>
  </aside>;
}
export function DemoMode() {
  const info = useDemoInfo();
  const [selected, setSelected] = useState<Outcome>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const select = async (outcome: Outcome) => {
    if (busy) return;
    setBusy(true); setError(undefined);
    try { await demoPost("/api/demo/next", { outcome }); setSelected(outcome); }
    catch { setError(d.failed); }
    finally { setBusy(false); }
  };
  if (!info?.simulator) return null;
  return <DemoControls info={info} selected={selected} busy={busy} error={error} onSelect={outcome => void select(outcome)} />;
}
