const button = document.querySelector('#cameraButton'), status = document.querySelector('#handStatus'), video = document.querySelector('#cameraPreview');
const sparks = [document.querySelector('#handSpark'), document.querySelector('#handSpark2')];
const hands = sparks.map(spark => ({spark, pinched:false, point:null, wrist:null, missing:0}));
let detector, stream, active = false, lastVideoTime = -1, lastNotice = '';
function say(text) { if (text !== lastNotice) { status.textContent = text; lastNotice = text; } }
function reset(hand) { hand.pinched=false; hand.point=null; hand.wrist=null; hand.missing=0; hand.spark.classList.remove('on'); }
function stop() { active=false; window.handActive=false; hands.forEach(reset); if(stream) stream.getTracks().forEach(t=>t.stop()); stream=null; video.srcObject=null; video.classList.remove('on'); button.textContent='开启手势烟花'; say('摄像头已关闭。点击按钮可以再次开启。'); }
button.addEventListener('click', async () => {
  if (active) { stop(); return; }
  button.disabled=true;
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('请使用 HTTPS 或本地服务器打开网页，并使用支持摄像头的浏览器。');
    say('正在加载手势识别，请稍候……');
    if (!detector) {
      const {HandLandmarker, FilesetResolver}=await import('./hand-assets/vision_bundle.mjs');
      const vision=await FilesetResolver.forVisionTasks('./hand-assets');
      detector=await HandLandmarker.createFromOptions(vision,{baseOptions:{modelAssetPath:'./hand-assets/hand_landmarker.task'},runningMode:'VIDEO',numHands:2});
    }
    say('请允许浏览器使用摄像头。');
    stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user'},audio:false});
    video.srcObject=stream; await video.play(); active=true; window.handActive=true; lastVideoTime=-1; video.classList.add('on');
    button.textContent='关闭摄像头'; say('双手都可以控制烟花：捏合移动，松开绽放。');
    cancelAnimationFrame(raf); raf=requestAnimationFrame(draw); requestAnimationFrame(track);
  } catch(err) { stop(); say('摄像头或手势模型启动失败：'+(err.message||'请检查摄像头权限。')); }
  finally { button.disabled=false; }
});
function distance(a,b) { return Math.hypot(a.x-b.x,a.y-b.y); }
function assign(detected) {
  const pairs=[];
  detected.forEach((landmarks,index)=>hands.forEach((state,slot)=>{ if(state.wrist) pairs.push({index,slot,d:distance(landmarks[0],state.wrist)}); }));
  pairs.sort((a,b)=>a.d-b.d);
  const used=new Set(), assigned=new Set();
  for(const pair of pairs) if(pair.d<.35 && !used.has(pair.index) && !assigned.has(pair.slot)) { update(hands[pair.slot],detected[pair.index]); used.add(pair.index); assigned.add(pair.slot); }
  detected.forEach((landmarks,index)=>{ if(used.has(index)) return; const slot=hands.findIndex((state,i)=>!assigned.has(i) && !state.wrist); if(slot>=0) { update(hands[slot],landmarks); assigned.add(slot); } });
  hands.forEach((state,i)=>{ if(!assigned.has(i) && ++state.missing>10) reset(state); });
}
function update(state, hand) {
  state.missing=0; state.wrist={x:hand[0].x,y:hand[0].y};
  const thumb=hand[4], index=hand[8], palm=distance(hand[0],hand[9])||.1;
  const gap=distance(thumb,index)/palm;
  const newPoint={x:(1-(thumb.x+index.x)/2)*innerWidth,y:(thumb.y+index.y)/2*innerHeight};
  if(!state.pinched && gap<.35) {state.pinched=true;state.point=newPoint;}
  if(state.pinched) {
    state.point={x:state.point.x*.65+newPoint.x*.35,y:state.point.y*.65+newPoint.y*.35};
    state.spark.style.left=state.point.x+'px';state.spark.style.top=state.point.y+'px';state.spark.classList.add('on');
    if(gap>.65) {burst(true,state.point);state.pinched=false;state.spark.classList.remove('on');}
  }
}
function track() {
  if(!active) return;
  try { if(video.readyState>=2 && video.currentTime!==lastVideoTime) { lastVideoTime=video.currentTime; assign(detector.detectForVideo(video,performance.now()).landmarks); } }
  catch(err) {stop();say('手势识别中断：'+err.message);return;}
  requestAnimationFrame(track);
}
window.addEventListener('pagehide',()=>{if(stream)stream.getTracks().forEach(t=>t.stop());});
