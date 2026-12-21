/* Local Web Audio scenes. No samples, URLs or content from the reference recording.
 * One scene owns every node and its one event timer. The fixed horizon is for
 * deterministic OfflineAudioContext renders; live scenes schedule a few seconds ahead. */
const SynSoundscape = (() => {
  function create(ctx, bus, preset, info, {random=Math.random, horizon=0}={}) {
    const start=ctx.currentTime, sources=[], nodes=[], transient=new Set();
    let stopped=false, timer=0, state={...info}, next;
    const gain=(v,to)=>{ const n=ctx.createGain(); n.gain.value=v; if(to) n.connect(to); nodes.push(n); return n; };
    const filt=(type,hz,q,to)=>{ const n=ctx.createBiquadFilter(); n.type=type; n.frequency.value=hz; n.Q.value=q; n.connect(to); nodes.push(n); return n; };
    const osc=(hz,type,to)=>{ const n=ctx.createOscillator(); n.type=type; n.frequency.value=hz; n.connect(to); n.start(start); sources.push(n); return n; };
    const lfo=(period,depth,param)=>osc(1/period,'sine',gain(depth,param));
    const out=gain(0,bus);
    out.gain.setTargetAtTime(1,start,0.22);
    const motion=[];
    function shower(length, base, drift, hz, period, pan) {
      // The discarded head overlaps the tail: looping never makes a step in the waveform.
      const sr=16000, n=Math.round(sr*length), fade=6400, raw=new Float32Array(n+fade);
      for(let i=0;i<raw.length;i++) raw[i]=2*random()-1;
      const buffer=ctx.createBuffer(1,n,sr), outData=buffer.getChannelData(0);
      for(let i=0;i<n;i++) {
        const j=i-(n-fade);
        outData[i]=j<0 ? raw[i+fade] : (1-j/fade)*raw[i+fade]+(j/fade)*raw[j];
      }
      let dest=out;
      if(ctx.createStereoPanner){ dest=ctx.createStereoPanner(); dest.pan.value=pan; dest.connect(out); nodes.push(dest); }
      const g=gain(base,dest); lfo(period,drift,g.gain);
      const low=filt('lowpass',hz,0.55,g); lfo(period*1.59,410,low.frequency);
      const high=filt('highpass',420,0.65,low);
      const source=ctx.createBufferSource(); source.buffer=buffer; source.loop=true;
      source.connect(high); source.start(start); sources.push(source);
    }
    function distant(hz,base,period){
      const g=gain(base,out); lfo(period,base*0.52,g.gain);
      const n=osc(hz,'sine',g); lfo(period*1.41,3,n.detune);
    }
    function softNote(at,hz,level,duration,pan,slide=1){
      const n=ctx.createOscillator(), envelope=ctx.createGain(), owned=[n,envelope];
      n.frequency.setValueAtTime(hz,at); n.frequency.exponentialRampToValueAtTime(hz*slide,at+duration);
      envelope.gain.setValueAtTime(0.00001,at);
      envelope.gain.exponentialRampToValueAtTime(level,at+Math.min(.18,duration*.18));
      envelope.gain.exponentialRampToValueAtTime(0.00001,at+duration);
      n.connect(envelope);
      if(ctx.createStereoPanner){ const p=ctx.createStereoPanner(); p.pan.value=pan; envelope.connect(p); p.connect(out); owned.push(p); }
      else envelope.connect(out);
      transient.add(n); n.onended=()=>{ transient.delete(n); for(const node of owned) node.disconnect(); };
      n.start(at); n.stop(at+duration+.01);
    }
    let mapFilter=null, dueGain=null;
    if(preset==='archive'){
      shower(11.43,.080,.027,3000,31.7,-.50);
      shower(17.91,.067,.022,1930,48.1,+.57);
      distant(146.8,.010,67.1); distant(222.1,.0055,41.3); distant(294.2,.0027,79);
      next=start+6+random()*5;
    } else {
      mapFilter=filt('lowpass',520,.7,out); lfo(22.2,170,mapFilter.frequency);
      [55,82.41,110,130.81,164.81,196,246.94].forEach((f,i)=>{
        const g=gain(0,mapFilter), n=osc(f,i<2?'sine':'triangle',g); n.detune.value=(random()-.5)*8;
        // Kept downstream of voice-level gating: a silent, locked voice is really silent.
        const amp=gain(.9,mapFilter); g.disconnect(); g.connect(amp); lfo(13+random()*19,.1,amp.gain); motion.push(g);
      });
      dueGain=gain(0,mapFilter); osc(116.5,'sine',dueGain); next=start+2.6;
    }
    function update(s) {
      state={...s};
      if(!mapFilter) return;
      const t=ctx.currentTime, count=Math.min(motion.length,2+Math.floor(state.done/6));
      motion.forEach((g,i)=>g.gain.setTargetAtTime(i<count?(i<2?.060:.026):0,t,.75));
      dueGain.gain.setTargetAtTime(Math.min(.04,state.due*.01),t,2);
      mapFilter.frequency.setTargetAtTime(state.scene==='intro'?760:520,t,1.8);
    }
    function schedule(){
      if(stopped) return;
      const until=horizon?start+horizon:ctx.currentTime+3;
      while(next<until){
        if(preset==='archive'){
          const hz=510+random()*290;
          softNote(next,hz,.006+random()*.004,.23+random()*.14,(random()-.5)*1.1,.76);
          next+=7.5+random()*16;
        }else{
          if(state.scene!=='topic') softNote(next,220*Math.pow(2,[12,15,17,19,22,24][Math.floor(random()*6)]/12),.030,2.4,(random()-.5)*.8);
          next+=state.scene==='intro'?1.6+random()*2.2:state.scene==='topic'?9+random()*9:3.5+random()*4.5;
        }
      }
      if(!horizon) timer=setTimeout(schedule,2200);
    }
    update(info); schedule();
    // Fast mute uses the parent bus. Disconnect all nodes here also when audio is suspended.
    return {update,stop(){ if(stopped)return; stopped=true; clearTimeout(timer);
      for(const src of [...sources,...transient]){try{src.stop();}catch(e){} src.disconnect();}
      transient.clear(); for(const n of nodes)n.disconnect(); out.disconnect();
    }};
  }
  return {create};
})();
