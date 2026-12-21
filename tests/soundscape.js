'use strict';
// Render the real node graph without an audio device or any network. The optional
// WAV is for listening to exactly this mix rather than a separately produced demo.
const {Suite,launch,ROOT}=require('./lib'),fs=require('fs'),path=require('path');
async function run(){
 const s=new Suite('soundscape'),browser=await launch();
 try{
  const p=await browser.newPage();await p.addScriptTag({path:path.join(ROOT,'engine/soundscape.js')});
  const result=await p.evaluate(async wantWave=>{
    const sr=22050,duration=78,ctx=new OfflineAudioContext(2,sr*duration,sr),bus=ctx.createGain(),master=ctx.createGain();
    bus.gain.value=.79;master.gain.value=.9;bus.connect(master);master.connect(ctx.destination);
    let seed=13579;const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
    SynSoundscape.create(ctx,bus,'archive',{scene:'topic',done:0,due:0},{random,horizon:duration});
    const buffer=await ctx.startRendering(),l=buffer.getChannelData(0),r=buffer.getChannelData(1);
    let sum=0,peak=0,maxJump=0,stereo=0,nonFinite=0,blocks=[],bs=0,lag=0,la=0,lb=0;
    for(let i=0;i<l.length;i++){
      const x=l[i],y=r[i];if(!Number.isFinite(x)||!Number.isFinite(y))nonFinite++;
      sum+=(x*x+y*y)/2;bs+=(x*x+y*y)/2;peak=Math.max(peak,Math.abs(x),Math.abs(y));
      if(i)maxJump=Math.max(maxJump,Math.abs(x-l[i-1]),Math.abs(y-r[i-1]));
      if(i>=sr*10){lag+=x*l[i-sr*10];la+=x*x;lb+=l[i-sr*10]**2;}
      stereo+=(x-y)**2;
      if((i+1)%(sr*5)===0){blocks.push(Math.sqrt(bs/(sr*5)));bs=0;}
    }
    const result={duration,nonFinite,peak,rms:Math.sqrt(sum/l.length),maxJump,stereoRms:Math.sqrt(stereo/l.length),
      fiveSecondRms:blocks,tenSecondCorrelation:lag/Math.sqrt(la*lb)};
    if(wantWave){
      const seconds=38,len=sr*seconds,bytes=new Uint8Array(44+len*4),d=new DataView(bytes.buffer);
      const ascii=(i,str)=>{for(const c of str)bytes[i++]=c.charCodeAt(0);};
      ascii(0,'RIFF');d.setUint32(4,bytes.byteLength-8,true);ascii(8,'WAVEfmt ');d.setUint32(16,16,true);
      d.setUint16(20,1,true);d.setUint16(22,2,true);d.setUint32(24,sr,true);d.setUint32(28,sr*4,true);d.setUint16(32,4,true);d.setUint16(34,16,true);
      ascii(36,'data');d.setUint32(40,len*4,true);
      for(let i=0;i<len;i++){const fade=Math.min(1,(len-1-i)/sr);d.setInt16(44+4*i,Math.round(l[i]*fade*32767),true);d.setInt16(46+4*i,Math.round(r[i]*fade*32767),true);}
      let raw='';for(let i=0;i<bytes.length;i+=16000)raw+=String.fromCharCode(...bytes.subarray(i,i+16000));result.wav=btoa(raw);
    }
    return result;
  },Boolean(process.env.SYN_PREFS_WAV));
  if(result.wav){fs.writeFileSync(process.env.SYN_PREFS_WAV,Buffer.from(result.wav,'base64'));delete result.wav;}
  if(process.env.SYN_PREFS_METRICS)fs.writeFileSync(process.env.SYN_PREFS_METRICS,JSON.stringify(result,null,2));
  await s.check('78s stereo render, finite audio throughout',result.nonFinite===0&&result.duration===78);
  await s.check('not silent; smooth, low peaks',result.rms>.005 && result.peak<.25 && result.maxJump<.20,result);
  await s.check('gentle but measurable long changes in energy',Math.max(...result.fiveSecondRms)>1.25*Math.min(...result.fiveSecondRms));
  await s.check('ten-second windows are not the same loop',Math.abs(result.tenSecondCorrelation)<.85);
  await s.check('rain/stereo variation reaches both ears',result.stereoRms>.006);
 }finally{await browser.close();}
 return s.result();
}
module.exports={run};
