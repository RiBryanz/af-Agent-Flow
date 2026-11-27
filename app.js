/* Tampilan dan kontrol animasi. */
(() => {
  const agents=[
    ['planner','Planning Zone','Planner','Strategi & perencanaan','\u25a4','buku catatan'],
    ['executor','Execution Zone','Executor','Implementasi & eksekusi','\u2615','cangkir'],
    ['reviewer','Review Zone','Reviewer','Evaluasi & kualitas','\u273f','tanaman']
  ];
  const office=document.querySelector('#office');
  agents.forEach(([id,zone,role,label,accessory,object],i)=>{
    const card=document.createElement('article');
    card.id=id;card.className='zone '+id;
    card.innerHTML=`<div class="zone-title"><span class="number">0${i+1}</span><h2>${zone}</h2></div><p class="muted small">${label}</p><div class="bubble"></div><div class="scene" role="img" aria-label="Karakter ${role}, meja, monitor, keyboard dan ${object}"><div class="mat"></div><div class="monitor"><span>${role} / workspace</span><i></i><i></i><i></i></div><div class="stand"></div><div class="desk"><div class="keyboard"></div><span class="accessory" aria-hidden="true">${accessory}</span></div><div class="leg left"></div><div class="leg right"></div><div class="character" aria-hidden="true"><div class="antenna"></div><div class="head"><i></i><i></i></div><div class="torso">${role[0]}</div><div class="feet"></div></div></div><div class="agent-info"><div><strong>${role}</strong><span class="muted small">Agent 0${i+1}</span><span class="revision-chip" hidden></span></div><span class="status">Siap</span></div>`;
    office.append(card);
  });


  const presets=[
    ['preset-product','Buat ringkasan produk untuk botol minum pintar yang mengingatkan pengguna untuk minum air.'],
    ['preset-coffee','Buat tiga ide konten media sosial untuk promosi kedai kopi lokal, lengkap dengan contoh caption singkat.'],
    ['preset-launch','Susun rencana peluncuran sederhana untuk aplikasi pengingat belajar bagi mahasiswa.']
  ];
  const task=document.querySelector('#task'), presetNote=document.querySelector('#preset-note');
  presets.forEach(([id,text])=>document.getElementById(id).addEventListener('click',()=>{
    if(isRunning)return;
    task.value=text;task.focus();
    presets.forEach(([other])=>document.getElementById(other).setAttribute('aria-pressed',String(id===other)));
    presetNote.textContent='Preset terpilih. Anda bisa mengedit tugas sebelum mulai. Mode simulasi tetap skenario contoh.';
  }));
  task.addEventListener('input',()=>{
    presets.forEach(([id])=>document.getElementById(id).setAttribute('aria-pressed','false'));
    presetNote.textContent='Tugas sudah diedit. Perubahan dipakai saat menjalankan mode API; simulasi tetap skenario contoh.';
  });
  // Keep anchored/focused panels clear of the sticky toolbar at any viewport width.
  if(typeof ResizeObserver==='function'){
    const toolbar=document.querySelector('.demo-toolbar');
    new ResizeObserver(()=>{
      document.documentElement.style.setProperty('--toolbar-offset',Math.ceil(toolbar.getBoundingClientRect().height+16)+'px');
    }).observe(toolbar);
  }
  const engine=window.AgentSimulation.create({pauseMs:1800});
  const start=document.querySelector('#start'), phase=document.querySelector('#phase'), detail=document.querySelector('#detail');
  const log=document.querySelector('#event-log');
  const animations=new Set();

  let viewGeneration=0, networkController=null;
  let isRunning=false, hasRun=false, phaseKind='ready', currentRevision=0;
  const rerun=document.querySelector('#rerun'), indicator=document.querySelector('#run-indicator');
  const statusLabels={idle:'Siap',thinking:'Berpikir',working:'Bekerja',handoff:'Mengantar',done:'Selesai'};
  const phaseLabels={ready:'Siap',thinking:'Berpikir',working:'Bekerja',handoff:'Handoff',revision:'Revisi',done:'Selesai',error:'Error'};
  const phaseSymbols={ready:'\u25cb',thinking:'\u25c7',working:'\u25b6',handoff:'\u21c4',revision:'\u21bb',done:'\u2713',error:'!'};
  function setPhase(kind,extra=''){
    phaseKind=kind;
    document.querySelector('.activity').dataset.phase=kind;
    phase.textContent=phaseSymbols[kind]+' '+phaseLabels[kind]+(extra?' / '+extra:'');
  }
  function setRunning(value){
    isRunning=value;
    start.disabled=value;rerun.disabled=value || !hasRun;mode.disabled=value;
    presets.forEach(([id])=>{document.getElementById(id).disabled=value;});
    task.readOnly=value;
    office.setAttribute('aria-busy',String(value));
    indicator.dataset.running=String(value);
    indicator.textContent=value?'Proses sedang berjalan':phaseKind==='error'?'Proses terhenti':hasRun?'Proses selesai':'Belum berjalan';
  }
  function showError(message,agent){
    setPhase('error',agents.find(([id])=>id===agent)?.[2] || 'Proses terhenti');
    detail.textContent=message;approval.textContent='ERROR: '+message+' Hasil tidak dianggap disetujui.';
    agents.forEach(([id])=>{
      const zone=document.getElementById(id);
      if(id===agent || (!agent && ['thinking','working','handoff'].includes(zone.dataset.status))){
        zone.dataset.error='true';zone.classList.remove('active');zone.querySelector('.status').textContent='! Error';
      }
    });
  }
  const mode=document.querySelector('#mode'), outputs=document.querySelector('#outputs'), approval=document.querySelector('#approval');
  function resetView(){
    currentRevision=0;
    agents.forEach(([id,,role])=>{
      const zone=document.getElementById(id);
      zone.classList.remove('active','done','revision');zone.dataset.status='idle';zone.dataset.error='false';
      zone.querySelector('.revision-chip').hidden=true;
      zone.querySelector('.character').style.visibility='';
      zone.querySelector('.status').textContent='Siap';
      zone.querySelector('.status').title='Status: idle';
      zone.querySelector('.bubble').textContent=role+' siap. Mode: '+(mode.value==='api'?'API nyata.':'simulasi lokal.');
    });
    log.replaceChildren();outputs.replaceChildren();approval.textContent='Belum ada hasil.';
    setPhase('ready');detail.textContent='Pilih tugas, periksa mode, lalu mulai. API nyata dibatasi maksimal 2 revisi.';
    setRunning(false);
  }
  async function transfer(event,context){
    const from=document.getElementById(event.from).querySelector('.character');
    const to=document.getElementById(event.to).querySelector('.character');
    const base=office.getBoundingClientRect(),a=from.getBoundingClientRect(),b=to.getBoundingClientRect();
    const actor=document.createElement('div');
    actor.className='traveler'+(event.revision?' revision':'');
    actor.style.left=(a.left-base.left)+'px';
    // A separate aisle keeps walking characters clear of desks and stationary agents.
    actor.style.top=(office.offsetHeight-98)+'px';
    if(event.delivery==='walk'){actor.append(from.cloneNode(true));from.style.visibility='hidden';}
    const packet=document.createElement('span');packet.className='packet';
    packet.textContent=event.revision?'R'+(Number(event.revision)||1):'DOC';actor.append(packet);office.append(actor);
    actor.setAttribute('aria-hidden','true');
    const dx=b.left-a.left;
    const duration=matchMedia('(prefers-reduced-motion: reduce)').matches?1:event.delivery==='walk'?2600:1900;
    let animation;
    try {
      const frames=event.delivery==='walk'?[{transform:'translateX(0)'},{transform:`translateX(${dx}px)`,offset:.45},{transform:`translateX(${dx}px)`,offset:.65},{transform:'translateX(0)'}]:[{transform:'translateX(0)'},{transform:`translateX(${dx}px)`}];
      animation=actor.animate(frames,{duration,easing:'ease-in-out',fill:'forwards'});
      animations.add(animation);
      const cancel=()=>animation.cancel();
      context.signal.addEventListener('abort',cancel,{once:true});
      try {if(context.signal.aborted)cancel();await animation.finished;}
      finally {context.signal.removeEventListener('abort',cancel);}
    } finally {if(animation)animations.delete(animation);actor.remove();if(context.isCurrent())from.style.visibility='';}
  }
  async function render(event,context){
    if(!context.isCurrent())return;
    const row=document.createElement('li');
    row.className=event.type==='rework_requested'?'revision':'';
    row.textContent=`${String(event.sequence).padStart(2,'0')} | ${event.type} | ${event.agent || 'system'}${event.to?' -> '+event.to:''} | ${event.status || event.message || ''}`;
    log.append(row);log.scrollTop=log.scrollHeight;
    agents.forEach(([id])=>{
      const zone=document.getElementById(id),status=event.state?.[id] || 'idle';
      zone.dataset.status=status;zone.querySelector('.status').textContent=statusLabels[status] || status;
      zone.querySelector('.status').title='Status: '+status;
      zone.classList.toggle('active',['thinking','working'].includes(status));
      zone.classList.toggle('done',status==='done');
    });

    const role=agents.find(([id])=>id===event.agent)?.[2] || '';
    if(event.type==='task_started')setPhase('thinking','Memulai '+(event.simulated?'simulasi':'API nyata'));
    if(event.type==='status_changed' && ['thinking','working'].includes(event.status)){
      setPhase(currentRevision?'revision':event.status,role+(currentRevision?' / R'+currentRevision:''));
    }
    if(event.type==='handoff'){
      const from=agents.find(([id])=>id===event.from)?.[2] || event.from;
      const to=agents.find(([id])=>id===event.to)?.[2] || event.to;
      setPhase('handoff',from+' \u2192 '+to+(event.revision?' / R'+(Number(event.revision)||1):''));
    }
    if(event.message)detail.textContent=event.message;
    if(agents.some(([id])=>id===event.agent) && event.message)document.getElementById(event.agent).querySelector('.bubble').textContent=event.message;
    if(event.type==='rework_requested'){
      currentRevision=Number(event.revision)||1;
      setPhase('revision','Permintaan R'+currentRevision);
      ['executor','reviewer'].forEach(id=>{const chip=document.getElementById(id).querySelector('.revision-chip');chip.hidden=false;chip.textContent='\u21bb Revisi '+currentRevision;});
      document.getElementById('executor').classList.add('revision');
      document.getElementById('reviewer').classList.add('revision');
    }

    if(event.type==='agent_output'){
      const card=document.createElement('article'),title=document.createElement('h3'),text=document.createElement('pre');
      const label=event.agent==='planner'?'Rencana Planner':event.agent==='executor'?(event.revision?'Hasil revisi '+event.revision:'Draf Executor'):'Catatan Reviewer';
      title.textContent=label+(typeof event.approved==='boolean'?' - '+(event.approved?'disetujui':'perlu revisi'):'');
      text.textContent=event.message;card.append(title,text);outputs.append(card);
    }
    if(event.type==='task_completed'){
      setPhase('done',event.simulated?'Simulasi selesai':event.approved?'Disetujui Reviewer':'Belum disetujui');
      approval.textContent=event.simulated?'SIMULASI selesai; bukan hasil model AI.':event.approved?'DISETUJUI Reviewer (model). Tetap periksa hasil secara mandiri.':'BELUM DISETUJUI: batas 2 revisi tercapai.';
      if(typeof event.final==='string'){
        const card=document.createElement('article'),title=document.createElement('h3'),text=document.createElement('pre');
        title.textContent='Hasil akhir / draf terakhir';text.textContent=event.final;card.append(title,text);outputs.append(card);
      }
    }
    if(event.type==='error')showError(event.message,event.agent);
    if(event.type==='handoff')await transfer(event,context);
  }

  function clearKeys(){
    document.querySelector('#api-key').value='';
    agents.forEach(([id])=>{document.querySelector('#'+id+'-api-key').value='';});
  }

  function validateRemoteEvent(event,expectedSequence){
    const fail=()=>{throw new Error('Format atau urutan event backend tidak valid. Hasil tidak dianggap disetujui.');};
    const isRole=role=>agents.some(([id])=>id===role);
    const isCount=(n,min=0)=>Number.isInteger(n) && n>=min && n<=2;
    if(!event || typeof event!=='object' || Array.isArray(event) || event.simulated!==false ||
       !window.AgentSimulation.types.includes(event.type) || event.sequence!==expectedSequence ||
       !Number.isInteger(event.sequence) || !event.state || typeof event.state!=='object' || Array.isArray(event.state) ||
       Object.keys(event.state).length!==3 || agents.some(([id])=>!window.AgentSimulation.statuses.includes(event.state[id])))fail();
    if(event.agent!==undefined && !isRole(event.agent) && !(event.type==='error' && event.agent==='system'))fail();
    if(event.type==='status_changed'){
      if(!isRole(event.agent) || !window.AgentSimulation.statuses.includes(event.status) || event.state[event.agent]!==event.status)fail();
    }else if(typeof event.message!=='string')fail();
    if(event.type==='agent_output' && (!isRole(event.agent) || !isCount(event.revision) || (event.approved!==undefined && typeof event.approved!=='boolean')))fail();
    if(event.type==='handoff' && (!isRole(event.from) || !isRole(event.to) || event.from===event.to || event.agent!==event.from || !isCount(event.revision) || !['walk','package'].includes(event.delivery)))fail();
    if(event.type==='rework_requested' && (event.agent!=='reviewer' || event.from!=='reviewer' || event.to!=='executor' || !isCount(event.revision,1)))fail();
    if(event.type==='task_completed' && (typeof event.approved!=='boolean' || !isCount(event.revisions) || typeof event.final!=='string'))fail();
    if(event.type==='error' && (event.approved!==false || typeof event.code!=='string' || !event.agent))fail();
  }
  async function runAPI(context){
    let reader, terminal=false, buffer='', sequence=0, idleTimer;
    const controller=networkController;
    const deadline=()=>{clearTimeout(idleTimer);idleTimer=setTimeout(()=>{if(context.isCurrent())controller.abort('timeout');},120000);};
    try {
      deadline();
      const capability=await fetch('/api/capabilities',{cache:'no-store',signal:context.signal});
      if(!context.isCurrent())return;
      const capabilityData=capability.ok?await capability.json():null;
      if(!context.isCurrent())return;
      if(capabilityData?.per_agent_config!==1)throw new Error('Backend belum mendukung konfigurasi per-agent. Hentikan server lama dan jalankan server.py terbaru. Key belum dikirim.');
      const body=JSON.stringify({
        api_key:document.querySelector('#api-key').value,
        base_url:document.querySelector('#base-url').value,
        model:document.querySelector('#model').value,
        task:document.querySelector('#task').value,
        agents:Object.fromEntries(agents.map(([id])=>[id,{
          api_key:document.querySelector('#'+id+'-api-key').value,
          base_url:document.querySelector('#'+id+'-base-url').value,
          model:document.querySelector('#'+id+'-model').value
        }]))
      });
      clearKeys();
      const response=await fetch('/api/run',{method:'POST',headers:{'Content-Type':'application/json'},signal:context.signal,body});
      if(!context.isCurrent()){await response.body?.cancel();return;}
      if(!response.ok){
        let message='Backend menolak permintaan (HTTP '+response.status+'). Periksa konfigurasi dan endpoint.';
        try{const body=await response.json();if(typeof body.error==='string')message=body.error;}catch{}
        throw new Error(message);
      }
      if(!response.body || !response.headers.get('Content-Type')?.includes('application/x-ndjson'))throw new Error('Respons backend bukan stream NDJSON. Pastikan server.py terbaru dijalankan.');
      reader=response.body.getReader();const decoder=new TextDecoder('utf-8',{fatal:true});
      async function line(text){
        if(!text.trim())return;
        if(terminal)throw new Error('Event diterima setelah proses selesai.');
        let event;try{event=JSON.parse(text);}catch{throw new Error('Stream berisi JSON tidak valid.');}
        validateRemoteEvent(event,sequence+1);sequence=event.sequence;
        if(!context.isCurrent())return;
        await render(event,context);
        if(event.type==='task_completed' || event.type==='error')terminal=true;
      }
      while(context.isCurrent()){
        const {value,done}=await reader.read();
        if(!context.isCurrent())break;
        deadline();
        buffer+=decoder.decode(value || new Uint8Array(),{stream:!done});
        if(buffer.length>3000000)throw new Error('Event stream terlalu besar.');
        let end;while((end=buffer.indexOf('\n'))>=0){const item=buffer.slice(0,end);buffer=buffer.slice(end+1);await line(item);}
        if(done){if(buffer.trim())await line(buffer);if(!terminal)throw new Error('Stream terputus sebelum task_completed atau error.');break;}
      }
    } finally {clearTimeout(idleTimer);if(context.isCurrent())clearKeys();if(reader){try{await reader.cancel();}catch{}reader.releaseLock();}}
  }
  function updateMode(){
    const api=mode.value==='api';
    document.querySelector('#mode-description').textContent=api?'Mode API nyata - dapat berbiaya':'Demo animasi - simulasi lokal';
    document.querySelector('#run-mode').textContent=api?'API NYATA':'SIMULASI LOKAL';
    start.textContent=api?'Mulai API nyata':'Mulai simulasi';
    document.querySelector('#mode-description').textContent+=api?' / Isi ulang key sebelum menjalankan lagi.':'';
  }
  mode.addEventListener('change',updateMode);
  async function startRun(){
    if(isRunning || engine.running || networkController)return;
    const token=++viewGeneration;
    resetView();setRunning(true);setPhase('thinking','Menyiapkan proses');
    try {
      if(mode.value==='api'){
        networkController=new AbortController();
        const signal=networkController.signal;
        await runAPI({signal,isCurrent:()=>token===viewGeneration && !signal.aborted});
      }else await engine.start(render);
    }catch(error){
      if(token===viewGeneration){
        const message=networkController?.signal.reason==='timeout'?'Tidak ada event selama 120 detik; koneksi dibatalkan.':error.name==='AbortError'?'Pembacaan dibatalkan.':error.message || 'Koneksi atau stream gagal.';
        showError(message);
        const row=document.createElement('li');row.textContent='CLIENT ERROR | '+message;log.append(row);
        animations.forEach(animation=>animation.cancel());
      }
    }finally{
      if(token===viewGeneration){networkController=null;hasRun=true;setRunning(false);updateMode();}
    }
  }
  start.addEventListener('click',startRun);
  rerun.addEventListener('click',startRun);
  document.querySelector('#reset').addEventListener('click',()=>{
    ++viewGeneration;engine.reset();networkController?.abort();networkController=null;
    animations.forEach(animation=>animation.cancel());animations.clear();
    office.querySelectorAll('.traveler').forEach(actor=>actor.remove());
    clearKeys();hasRun=false;resetView();updateMode();
  });
  resetView();updateMode();
})();
