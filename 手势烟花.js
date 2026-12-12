const button = document.querySelector('#cameraButton'), status = document.querySelector('#handStatus'), video = document.querySelector('#cameraPreview');
const sparks = [document.querySelector('#handSpark'), document.querySelector('#handSpark2')];
const hands = sparks.map(spark => ({spark, pinched:false, point:null, wrist:null, missing:0}));
let detector, stream, active=false, starting=false, controller=null, sequence=0, lastVideoTime=-1, lastNotice='';
function say(text) { if(text!==lastNotice) { status.textContent=text; lastNotice=text; } }
function reset(hand) { hand.pinched=false; hand.point=null; hand.wrist=null; hand.missing=0; hand.spark.classList.remove('on'); }
function stop(message='摄像头已关闭。点击按钮可以再次开启。') {
  sequence++; active=false; starting=false; window.handActive=false;
  if(controller) controller.abort(); controller=null; hands.forEach(reset);
  if(stream) stream.getTracks().forEach(t=>t.stop()); stream=null;
  video.srcObject=null; video.classList.remove('on'); button.disabled=false;
  button.textContent='开启手势烟花'; say(message);
}
function errorText(err) {
  if(err.name==='NotAllowedError' || err.name==='PermissionDeniedError') return '摄像头权限被拒绝，请在浏览器设置中允许此网页使用摄像头。';
  if(err.name==='NotFoundError') return '没有找到摄像头，请检查设备连接。';
  if(err.name==='NotReadableError') return '摄像头正忙，请关闭其他使用摄像头的应用后再试。';
  return '加载失败：'+(err.message||'请检查网络后重新尝试。');
}
async function download(url,label,progress,signal) {
  const response=await fetch(url,{signal});
  if(!response.ok) throw new Error(label+'下载失败（'+response.status+'）');
  const total=Number(response.headers.get('content-length'))||0;
  const report=()=>{
    const entries=Object.values(progress);
    const received=entries.reduce((sum,p)=>sum+p.loaded,0);
    const size=entries.reduce((sum,p)=>sum+p.total,0);
    const done=entries.every(p=>p.total>0);
    say('正在下载手势识别文件：'+(done&&size ? Math.min(99,Math.floor(received/size*100))+'%':'已下载 '+(received/1048576).toFixed(1)+' MB')+'。首次使用可能需要一些时间，可点击按钮停止。');
  };
  progress[label]={loaded:0,total}; report();
  if(!response.body || !response.body.getReader) {
    const buffer=await response.arrayBuffer();progress[label].loaded=buffer.byteLength;report();return buffer;
  }
  const reader=response.body.getReader(), chunks=[];let loaded=0;
  while(true){const part=await reader.read();if(part.done)break;chunks.push(part.value);loaded+=part.value.byteLength;progress[label].loaded=loaded;report();}
  return await new Blob(chunks).arrayBuffer();
}
async function decompress(buffer) {
  const output=new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
  return await new Response(output).arrayBuffer();
}
async function createDetector(signal) {
  say('正在准备手势识别……');
  const {HandLandmarker,FilesetResolver}=await import('./hand-assets/vision_bundle.mjs');
  const vision=await FilesetResolver.forVisionTasks('./hand-assets');
  const gzip=typeof DecompressionStream==='function' && typeof Blob.prototype.stream==='function';
  const progress={runtime:{loaded:0,total:0},model:{loaded:0,total:0}};
  const [runtimeData,modelData]=await Promise.all([
    download(vision.wasmBinaryPath+(gzip?'.gz':''),'runtime',progress,signal),
    download('./hand-assets/hand_landmarker.task'+(gzip?'.gz':''),'model',progress,signal)
  ]);
  if(signal.aborted) throw new DOMException('Stopped','AbortError');
  say('文件下载完成，正在启动双手识别……');
  const [wasm,model]=gzip?await Promise.all([decompress(runtimeData),decompress(modelData)]):[runtimeData,modelData];
  const wasmUrl=URL.createObjectURL(new Blob([wasm],{type:'application/wasm'}));
  try {
    return await HandLandmarker.createFromOptions({...vision,wasmBinaryPath:wasmUrl},{baseOptions:{modelAssetBuffer:new Uint8Array(model)},runningMode:'VIDEO',numHands:2});
  } finally { URL.revokeObjectURL(wasmUrl); }
}
button.addEventListener('click',async()=>{
  if(active||starting){stop();return;}
  const run=++sequence;starting=true;controller=new AbortController();
  button.textContent='停止加载';say('请允许浏览器使用摄像头……');
  try {
    if(!navigator.mediaDevices?.getUserMedia) throw new Error('请通过 HTTPS 网页打开，并使用支持摄像头的浏览器。');
    const camera=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user'},audio:false});
    if(run!==sequence){camera.getTracks().forEach(t=>t.stop());return;}
    stream=camera;video.srcObject=stream;await video.play();video.classList.add('on');
    if(!detector){const created=await createDetector(controller.signal);if(run!==sequence){created.close();return;}detector=created;}
    if(run!==sequence)return;
    starting=false;active=true;window.handActive=true;lastVideoTime=-1;
    button.textContent='关闭摄像头';say('双手都可以控制烟花：捏合拇指和食指移动，分开绽放。');
    cancelAnimationFrame(raf);raf=requestAnimationFrame(draw);requestAnimationFrame(track);
  }catch(err){if(run!==sequence||err.name==='AbortError')return;stop(errorText(err));}
});
function distance(a,b) { return Math.hypot(a.x-b.x,a.y-b.y); }
function assign(detected) {
  const pairs=[];
  detected.forEach((landmarks,index)=>hands.forEach((state,slot)=>{if(state.wrist)pairs.push({index,slot,d:distance(landmarks[0],state.wrist)});}));
  pairs.sort((a,b)=>a.d-b.d);const used=new Set(),assigned=new Set();
  for(const pair of pairs)if(pair.d<.35&&!used.has(pair.index)&&!assigned.has(pair.slot)){update(hands[pair.slot],detected[pair.index]);used.add(pair.index);assigned.add(pair.slot);}
  detected.forEach((landmarks,index)=>{if(used.has(index))return;const slot=hands.findIndex((state,i)=>!assigned.has(i)&&!state.wrist);if(slot>=0){update(hands[slot],landmarks);assigned.add(slot);}});
  hands.forEach((state,i)=>{if(!assigned.has(i)&&++state.missing>10)reset(state);});
}
function update(state,hand) {
  state.missing=0;state.wrist={x:hand[0].x,y:hand[0].y};
  const thumb=hand[4],index=hand[8],palm=distance(hand[0],hand[9])||.1;
  const gap=distance(thumb,index)/palm;
  const newPoint={x:(1-(thumb.x+index.x)/2)*innerWidth,y:(thumb.y+index.y)/2*innerHeight};
  if(!state.pinched&&gap<.35){state.pinched=true;state.point=newPoint;}
  if(state.pinched){
    state.point={x:state.point.x*.65+newPoint.x*.35,y:state.point.y*.65+newPoint.y*.35};
    state.spark.style.left=state.point.x+'px';state.spark.style.top=state.point.y+'px';state.spark.classList.add('on');
    if(gap>.65){burst(true,state.point);state.pinched=false;state.spark.classList.remove('on');}
  }
}
function track(){
  if(!active)return;
  try{if(video.readyState>=2&&video.currentTime!==lastVideoTime){lastVideoTime=video.currentTime;assign(detector.detectForVideo(video,performance.now()).landmarks);}}
  catch(err){stop('手势识别中断：'+err.message);return;}
  requestAnimationFrame(track);
}
window.addEventListener('pagehide',()=>{if(stream)stream.getTracks().forEach(t=>t.stop());});
