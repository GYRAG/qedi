// MOCK: Each selection loads a fictional 72 GEL order against 180 GEL of available budget.
// Real: The bank returns the state, period ledger, immutable receipts and verified rail details.
// These fixed display fixtures do not authorize payments or perform accounting.
(() => {
  const specimens = {
    pending_approval: {name:"Awaiting approval", icon:"clock", fill:"#ffbdad", body:"შეკვეთა 60 ₾-იან ლიმიტს 12 ₾-ით აჭარბებს. გადაწყვეტილება მხოლოდ ამ კალათას ეხება.", funds:[180,0,0]},
    reserved: {name:"Budget reserved", icon:"lock", fill:"#e7e1ff", body:"72 ₾ ბიუჯეტში ამ შეკვეთისთვის გადაიდო. ბანკში გადახდის მოთხოვნა ჯერ არ გაგზავნილა.", funds:[108,72,0]},
    submitting: {name:"Sending payment", icon:"send", fill:"#dbe4ff", body:"გადახდის მოთხოვნა ბანკში იგზავნება. 72 ₾ დარეზერვებულია. პასუხი აქ გამოჩნდება.", funds:[108,72,0]},
    unknown: {name:"Awaiting bank result", icon:"search", fill:"#cfc1ff", body:"ბანკის პასუხი დაგვიანდა. 72 ₾ კვლავ დარეზერვებულია. შეგიძლია გადაამოწმო სტატუსი.", funds:[108,72,0]},
    held: {name:"Card hold", icon:"pause", fill:"#d6d5fb", body:"ბანკმა ბარათზე 72 ₾ დაბლოკა. მაღაზიას თანხა ჯერ არ მიუღია. ბლოკირების გაუქმება შეგიძლია.", funds:[108,72,0]},
    captured: {name:"Paid", icon:"check", fill:"#dcfa76", body:"მაღაზიამ 72 ₾ მიიღო. გადახდის ჩანაწერი და შეკვეთის შემადგენლობა ქვემოთაა.", funds:[108,0,72]},
    released: {name:"Hold released", icon:"unlock", fill:"#d9eddc", body:"ბლოკირება მოიხსნა. 72 ₾ ისევ ხელმისაწვდომია და მაღაზიას თანხა არ ჩამოუჭრია.", funds:[180,0,0]},
    refunded: {name:"Refunded", icon:"return", fill:"#cbe9ce", body:"გადახდილი 72 ₾-დან 18 ₾ დაგიბრუნდა. ამ შეკვეთის საბოლოო ხარჯია 54 ₾.", funds:[126,0,54]},
    declined: {name:"Declined", icon:"stop", fill:"#f5d6cf", body:"ბანკმა გადახდა უარყო. თანხა არ ჩამოჭრილა და ამ შეკვეთაზე რეზერვი მოხსნილია.", funds:[180,0,0]}
  };
  const paths = {
    clock:"M12 7v5l3 2 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
    lock:"M6 10h12v10H6z M8 10V7a4 4 0 0 1 8 0v3",
    send:"m3 11 17-7-5 17-4-8-8-2z M11 13l9-9",
    search:"M16 16l5 5 M18 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0",
    pause:"M8 5v14 M16 5v14", check:"m4 12 5 5L20 6",
    unlock:"M6 10h12v10H6z M8 10V7a4 4 0 0 1 7.6-1.7",
    return:"m8 4-5 5 5 5 M4 9h10a5 5 0 1 1 0 10h-3",
    stop:"M5 5h14v14H5z M9 12h6"
  };
  const enRoute = ["pending_approval","reserved","submitting"];
  const routes = {
    pending_approval:enRoute.slice(0,1), reserved:enRoute.slice(0,2), submitting:enRoute,
    unknown:[...enRoute,"unknown"], held:[...enRoute,"held"],
    captured:[...enRoute,"held","captured"], released:[...enRoute,"held","released"],
    refunded:[...enRoute,"held","captured","refunded"], declined:[...enRoute,"declined"]
  };
  const panel = document.querySelector("#payment-specimen");
  const picker = document.querySelector("#payment-select");
  const choices = document.querySelector("#payment-options");
  const announce = document.createElement("div");
  announce.setAttribute("role","status");
  announce.lang = "ka";
  announce.className = "sronly";
  panel.after(announce);
  let state, history, reason, fullRefund, verified;
  function icon(name) {
    return '<span class="q-payment-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="'+paths[name]+'"/></svg></span>';
  }
  function action(name,label,quiet=false) {
    return '<button class="q-button" data-step="'+name+'"'+(quiet?' data-tone="quiet"':'')+'>'+label+'</button>';
  }
  function details(title,content) {
    return '<details class="q-disclosure"><summary>'+title+'</summary>'+content+'</details>';
  }
  function lines(rows) {
    return '<dl>'+rows.map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+value+'</dd></div>').join("")+'</dl>';
  }
  function budget(funds) {
    const labels = ["ხელმისაწვდომი","რეზერვი","ხარჯი"];
    const parts = ["available","held","spent"];
    const bars = funds.map((n,i)=>n?'<i data-part="'+parts[i]+'" style="flex:'+n+'"></i>':'').join("");
    const legend = funds.map((n,i)=>'<span data-part="'+parts[i]+'">'+labels[i]+' '+n+' ₾</span>').join("");
    return '<div class="q-budget-split"><div aria-hidden="true" class="q-budget-track">'+bars+'</div><div class="q-budget-key">'+legend+'</div></div>';
  }
  function paymentActions() {
    if (state==="pending_approval") return action("review","მოთხოვნის განხილვა");
    if (state==="held") return action("cancel","ბლოკირების გაუქმება",true);
    if (state==="unknown" || state==="submitting") return action("status","სტატუსის შემოწმება",true);
    if (state==="captured") return action("receipt","ქვითრის ნახვა",true);
    if (state==="refunded") return action("refund",fullRefund?"ნაწილობრივი დაბრუნების მაგალითი":"სრული დაბრუნების მაგალითი",true);
    return "";
  }
  function render(focus=false) {
    const s=specimens[state];
    const funds=state==="refunded" && fullRefund ? [180,0,0] : s.funds;
    const body=reason || (fullRefund && state==="refunded"?"გადახდილი 72 ₾ სრულად დაგიბრუნდა. თანხა ბიუჯეტში ისევ ხელმისაწვდომია.":s.body);
    const events=history.map((key,i)=>'<li><time>14:'+String(20+i).padStart(2,"0")+'</time>'+states[key][0]+'</li>').join("");
    const evidence=state==="unknown" ? details("ანალიტიკოსის ხედი · სიმულატორი", '<div class="q-evidence"><h4>გადახდის შედეგის დაზუსტება</h4><p>შეადარე გადახდის ნომერი, თანხა და ვალუტა ბანკის ჩანაწერს.</p>'+action("evidence","სიმულატორის ჩანაწერის ნახვა",true)+'<div id="verification"></div></div>') : "";
    const heroAmount=state==="refunded" && !fullRefund ? 18 : 72;
    const refundLine = state==="refunded" ? lines([["საწყისი გადახდა","72 ₾"],["დაბრუნებული თანხა",fullRefund?"72 ₾":"18 ₾"]]) : "";
    panel.innerHTML='<div class="q-payment-banner" style="--state-fill:'+s.fill+'"><i class="q-shape" data-shape="ripple" aria-hidden="true"></i><div class="q-payment-byline">'+icon(s.icon)+'<span>'+states[state][0]+'</span><small class="q-demo-label">დემო</small></div><h3 tabindex="-1">უბნის ბაზარი</h3><div class="q-payment-amount">'+heroAmount+' <small>₾</small></div></div><div class="q-payment-body"><p>'+body+'</p>'+refundLine+budget(funds)+'<div class="q-payment-actions">'+paymentActions()+'</div><div id="state-feedback" role="status"></div>'+details("კალათის ნახვა",lines([["ხილი · 2 × 12 ₾","24 ₾"],["სასურსათო ნაკრები","48 ₾"],["სულ","72 ₾"]]))+details("გადახდის ისტორია",'<ol class="q-payment-events">'+events+'</ol>')+evidence+'</div>';
    picker.value=state;
    for(const b of choices.children) b.setAttribute("aria-pressed", String(b.dataset.state===state));
    if(focus) panel.querySelector("h3").focus({preventScroll:true});
    announce.textContent=states[state][0]+" · "+body;
  }
  function select(key) {
    state=key; history=routes[key].slice(); reason=""; fullRefund=false; verified=false; render();
  }
  function move(key,explanation="") {
    state=key; history.push(key); reason=explanation; verified=false; render(true);
  }
  for(const [key,s] of Object.entries(specimens)) {
    picker.add(new Option(s.name,key));
    const b=document.createElement("button");
    b.dataset.state=key; b.style.setProperty("--state-fill",s.fill);
    b.innerHTML=icon(s.icon)+s.name;
    choices.append(b);
  }
  picker.addEventListener("change",()=>select(picker.value));
  choices.addEventListener("click",event=>{const b=event.target.closest("[data-state]");if(b)select(b.dataset.state);});
  panel.addEventListener("click",event=>{
    const b=event.target.closest("[data-step]");
    if(!b)return;
    const feedback=panel.querySelector("#state-feedback");
    switch(b.dataset.step) {
      case "receipt":
        openDialog("გადახდის ქვითარი",'<p>'+statusLabel("captured")+'</p>'+lines([["მაღაზია","უბნის ბაზარი"],["გადახდილი თანხა","72.00 ₾"],["გადახდა","pay_demo_072"],["ქსელში დალუქვა","მოლოდინშია"]])+'<button class="q-button" data-close>დახურვა</button>',b);
        break;
      case "review":
        openDialog("უბნის ბაზარი · 72 ₾",lines([["შეკვეთის ლიმიტი","60 ₾"],["გადაჭარბება","12 ₾"]])+ '<p>დასტური მხოლოდ ამ კალათაზე ვრცელდება.</p>'+action("accept","დადასტურება · დემო")+action("reject","უარყოფა",true),b);
        break;
      case "cancel":
        openDialog("ბლოკირების გაუქმება",'<p>გაუქმების შემდეგ 72 ₾ ბიუჯეტში გათავისუფლდება.</p>'+action("release","გაუქმების დადასტურება · დემო")+'<button class="q-button" data-tone="quiet" data-close>დახურვა</button>',b);
        break;
      case "status":
        feedback.textContent=state==="unknown"?"შემოწმებულია · ბანკის საბოლოო პასუხს ჯერ ველით. რეზერვი ძალაშია.":"შემოწმებულია · მოთხოვნა დამუშავების პროცესშია.";
        break;
      case "evidence": {
        verified=true;
        const evidence=panel.querySelector("#verification");
        evidence.innerHTML=lines([["გადახდის ნომერი","pay_demo_072"],["ბანკის ჩანაწერი","pay_demo_072"],["თანხა და ვალუტა","72.00 GEL"],["ბანკის სტატუსი",states.held[0]]])+action("reconcile","შედეგის დაფიქსირება · დემო");
        evidence.querySelector("button").focus(); break;
      }
      case "reconcile": if(verified && state==="unknown") move("held"); break;
      case "refund": fullRefund=!fullRefund;render(true);break;
    }
  });
  dialog.addEventListener("click",event=>{
    const b=event.target.closest("[data-step]");
    if(!b)return;
    const step=b.dataset.step;
    if(step==="accept" && state==="pending_approval"){dialog.close();move("reserved");}
    if(step==="reject" && state==="pending_approval"){dialog.close();move("declined","მოთხოვნა უარყავი. 72 ₾ ბიუჯეტში ხელმისაწვდომია.");}
    if(step==="release" && state==="held"){dialog.close();move("released");}
  });
  select("unknown");
})();
