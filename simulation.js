/* State/event engine. No DOM, network, or AI calls. Each consumer is awaited. */
(() => {
  const statuses = Object.freeze(['idle','thinking','working','handoff','done']);
  const types = Object.freeze(['task_started','status_changed','agent_output','handoff','rework_requested','task_completed','error']);
  function create({pauseMs = 900} = {}) {
    let generation=0, controller=null, running=false, sequence=0;
    let state={planner:'idle',executor:'idle',reviewer:'idle'};
    const snapshot=()=>({...state});
    function reset(){generation++;controller?.abort();controller=null;running=false;sequence=0;state={planner:'idle',executor:'idle',reviewer:'idle'};}
    async function start(consume) {
      if(running)return false;
      reset();running=true;
      const runId=generation, abort=new AbortController();controller=abort;
      const check=()=>{if(abort.signal.aborted || runId!==generation)throw new DOMException('Cancelled','AbortError');};
      const wait=()=>new Promise((resolve,reject)=>{
        check();const done=()=>{abort.signal.removeEventListener('abort',cancel);resolve();};
        const timer=setTimeout(done,pauseMs);
        const cancel=()=>{clearTimeout(timer);reject(new DOMException('Cancelled','AbortError'));};
        abort.signal.addEventListener('abort',cancel,{once:true});
      });
      const emit=async(type,data={})=>{
        check();const event=Object.freeze({type,runId,sequence:++sequence,simulated:true,...data,state:snapshot()});
        await consume(event,{signal:abort.signal,isCurrent:()=>runId===generation && !abort.signal.aborted});check();
      };
      const status=async(agent,status)=>{check();state[agent]=status;await emit('status_changed',{agent,status});};
      const output=async(agent,message)=>{await emit('agent_output',{agent,message});await wait();};
      const hand=async(from,to,revision=false,delivery='walk')=>{
        await status(from,'handoff');
        await emit('handoff',{agent:from,from,to,revision,delivery,message:revision?'Dokumen revisi dikirim.':'Dokumen contoh diserahkan.'});
        await status(from,from==='reviewer'?'idle':'done');
      };
      try {
        await emit('task_started',{message:'SIMULASI: membuat halaman ringkasan proyek.'});
        await status('planner','thinking');await output('planner','Saya memahami tugas contoh dan menentukan kriteria selesai.');
        await status('planner','working');await output('planner','Rencana: buat ringkasan, periksa kejelasan, lalu revisi bila perlu.');
        await hand('planner','executor');
        await status('executor','working');await output('executor','Draf pertama selesai. Saya serahkan kepada Reviewer.');
        await hand('executor','reviewer');
        await status('reviewer','thinking');await output('reviewer','Draf diperiksa. Ada satu bagian yang perlu diperjelas.');
        await emit('rework_requested',{agent:'reviewer',from:'reviewer',to:'executor',revision:1,message:'Revisi 1: tambahkan kriteria selesai pada ringkasan.'});
        await hand('reviewer','executor',true);
        await status('executor','working');await output('executor','Revisi 1 selesai: kriteria selesai sudah ditambahkan.');
        await hand('executor','reviewer',true,'package');
        await status('reviewer','thinking');await output('reviewer','Hasil revisi sesuai kriteria. Saya setujui hasil contoh ini.');
        await status('reviewer','done');
        await emit('task_completed',{message:'Simulasi selesai: hasil disetujui setelah satu revisi.',revisions:1});
        return true;
      } catch(error) {
        if(abort.signal.aborted || runId!==generation)return false;
        try {await emit('error',{message:'Simulasi terhenti: '+error.message});} catch(_) { /* UI may also be unavailable. */ }
        return false;
      } finally {if(runId===generation){running=false;controller=null;}}
    }
    return {start,reset,getState:snapshot,get running(){return running;}};
  }
  window.AgentSimulation={create,statuses,types};
})();
