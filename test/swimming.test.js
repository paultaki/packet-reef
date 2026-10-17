import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
const threeURL = new URL('../public/vendor/three.module.js', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`export function resolve(specifier, context, next) {
  return next(specifier === 'three' ? ${JSON.stringify(threeURL)} : specifier, context);
}`), import.meta.url);
const THREE = await import('../public/vendor/three.module.js');
const { Reef } = await import('../public/fish.js');
const { buildCreature } = await import('../public/species.js');
const flow = id => ({ id, cls:'https', inBps:0, outBps:0 });
function setup() {
  const reef = new Reef(new THREE.Scene());
  const camera = new THREE.PerspectiveCamera(55, 1.4, .1, 220);
  camera.position.set(0,4,30);camera.lookAt(0,0,0);camera.updateMatrixWorld();
  return {reef,camera};
}
test('idle flows cruise laterally without a centroid pulling them to a standstill', () => {
  const {reef,camera}=setup();reef.applySnapshot({flows:[flow('idle')]});
  const c=reef.creatures.get('idle');c.group.position.set(0,0,0);c.dir=1;c.yaw=0;
  for(let n=0;n<180;n++)reef.update(1/60,n/60,camera);
  assert.ok(c.group.position.x > 5);
  reef.applySnapshot({flows:[flow('idle')]});assert.equal(c.dir,1);
});
test('closed flows leave at full size and are removed only beyond the view',()=>{
  const {reef,camera}=setup();reef.applySnapshot({flows:[flow('exit')]});
  const c=reef.creatures.get('exit');c.group.position.set(0,0,0);c.dir=1;c.yaw=0;c.scl=c.targetScale;c.group.scale.setScalar(c.scl);
  reef.applySnapshot({flows:[]});
  for(let n=0;n<60;n++)reef.update(1/60,n/60,camera);
  assert.equal(c.dead,false);assert.ok(c.group.scale.x>.5);assert.ok(c.group.position.x>4);
  for(let n=60;n<1500;n++)reef.update(1/60,n/60,camera);
  assert.equal(reef.creatures.size,0);
});
test('offscreen live swimmers wrap once and continue inward',()=>{
  const {reef,camera}=setup();reef.applySnapshot({flows:[flow('wrap')]});
  const c=reef.creatures.get('wrap');c.group.position.set(70,0,0);c.dir=1;c.yaw=0;
  reef.update(1/60,0,camera);const x=c.group.position.x;assert.ok(x<0);
  reef.update(1/60,1/60,camera);assert.ok(c.group.position.x<0);assert.ok(c.group.position.x>x);
});
test('departure pool stays bounded under sustained connection churn',()=>{
  const {reef}=setup();
  for(let i=0;i<8;i++)reef.applySnapshot({flows:Array.from({length:150},(_,j)=>flow(`${i}-${j}`))});
  assert.ok(reef.creatures.size<=300);
});
test('HTTPS appearance is stable per flow and includes five silhouettes/palettes',()=>{
  const names=new Set();
  for(let i=0;i<60;i++) {const a=buildCreature('https',String(i));names.add(a.userData.specimen);assert.equal(a.userData.specimen,buildCreature('https',String(i)).userData.specimen);}
  assert.equal(names.size,5);
});
test('full departure pool never applies a new class to an old body',()=>{
  const {reef}=setup();
  reef.applySnapshot({flows:Array.from({length:150},(_,j)=>flow(`a-${j}`))});
  reef.applySnapshot({flows:[]});
  reef.applySnapshot({flows:Array.from({length:150},(_,j)=>flow(`b-${j}`))});
  const original=reef.creatures.get('b-0');
  reef.applySnapshot({flows:[{...flow('b-0'),cls:'tcpOther'}]});
  assert.equal(original.dying,true);assert.equal(original.flow.cls,'https');
  assert.ok(reef.creatures.size<=300);
});
test('offscreen departures release capacity on the next snapshot without waiting for motion',()=>{
  const {reef,camera}=setup();reef.applySnapshot({flows:[flow('old')]});
  const c=reef.creatures.get('old');c.group.position.set(100,0,0);c.yaw=0;
  reef.update(0,0,camera);reef.applySnapshot({flows:[]});
  reef.applySnapshot({flows:[flow('new')]});
  assert.equal(reef.creatures.has('old'),false);assert.equal(reef.creatures.has('new'),true);
});
test('both cruising directions steer away from a neighbour in depth',()=>{
  for (const dir of [-1,1]) {
    const {reef}=setup();reef.applySnapshot({flows:[flow('one'),flow('two')]});
    const [a,b]=[...reef.creatures.values()];
    a.dir=dir;a.yaw=dir===1?0:Math.PI;b.yaw=a.yaw;
    a.group.position.set(0,0,0);b.group.position.set(0,0,1);
    assert.ok(-Math.sin(a.flockYaw(0,[a,b]))<0);
  }
});
test('new uploads and downloads face into the tank immediately',()=>{
  const {reef}=setup();
  for(let i=0;i<30;i++) {
    reef.applySnapshot({flows:[{...flow('upload'),outBps:500}, {...flow('download'),inBps:500}]});
    assert.equal(reef.creatures.get('upload').yaw,Math.PI);
    assert.equal(reef.creatures.get('download').yaw,0);
  }
});
test('individual size and pace vary but remain stable when a flow returns',()=>{
  const {reef}=setup();const flows=Array.from({length:30},(_,i)=>flow(`variety-${i}`));reef.applySnapshot({flows});
  const sizes=[...reef.creatures.values()].map(c=>c.individualSize);
  assert.ok(Math.max(...sizes)-Math.min(...sizes)>.4);
  for(const c of reef.creatures.values()) {assert.ok(c.individualSize>=.62&&c.individualSize<=1.34);assert.ok(c.cruisePace>=.75&&c.cruisePace<=1.3);}
  const original=reef.creatures.get('variety-0').targetScale;
  reef.applySnapshot({flows:[]});reef.applySnapshot({flows});
  assert.equal(reef.creatures.get('variety-0').targetScale,original);
});
test('octopus arms extend downward and outward instead of crossing the head',()=>{
  const g=buildCreature('vpn','octopus');g.updateMatrixWorld(true);
  assert.equal(g.userData.anim.limbs.length,8);
  for(const arm of g.userData.anim.limbs) {
    const tip=arm.userData.flex.bones[3].getWorldPosition(new THREE.Vector3());
    const radial=arm.position.clone().sub(new THREE.Vector3(.36,.02,0));
    assert.ok(tip.y<arm.position.y);
    assert.ok(tip.clone().sub(arm.position).dot(radial)>0);
  }
});
test('choosing an app frees unrelated capacity and materializes its real creatures',()=>{
  const {reef}=setup();
  const crowded=Array.from({length:150},(_,i)=>({...flow(`crowd-${i}`),proc:'Other'}));
  const chosen={...flow('wanted'),proc:'Chosen'};
  const snapshot={flows:[...crowded,chosen]};reef.applySnapshot(snapshot);
  assert.equal(reef.creatures.has('wanted'),false);
  reef.setAppFilter('Chosen',snapshot);
  assert.equal(reef.creatures.size,1);assert.equal(reef.creatures.get('wanted').group.visible,true);
  reef.applySnapshot(snapshot);assert.equal(reef.creatures.size,1);
  reef.setAppFilter(null,snapshot);assert.ok(reef.creatures.size>1);
});
test('soft limbs have normalized weights, finite geometry and separate skeletons',()=>{
  for(const cls of ['quic','vpn','udpOther']) {
    const a=buildCreature(cls,'a'),b=buildCreature(cls,'b');
    for(let j=0;j<a.userData.anim.limbs.length;j++) {
      const x=a.userData.anim.limbs[j],y=b.userData.anim.limbs[j];
      assert.equal(x.geometry,y.geometry);assert.notEqual(x.skeleton,y.skeleton);
      const w=x.geometry.attributes.skinWeight.array;
      for(let i=0;i<w.length;i+=4)assert.ok(Math.abs(w[i]+w[i+1]+w[i+2]+w[i+3]-1)<1e-6);
      assert.ok([...x.geometry.attributes.position.array].every(Number.isFinite));
    }
  }
});

const { animateFish } = await import('../public/fish-anatomy.js');
test('fish spine bends the tail while keeping the head steady and each animal independent',()=>{
  for(const cls of ['https','http','dns','ssh','tcpOther','icmp']) {
    const a=buildCreature(cls,'rig'),b=buildCreature(cls,'rig'),anim=a.userData.anim;
    assert.equal(anim.style,'spine');assert.notEqual(anim.skeleton,b.userData.anim.skeleton);
    const meshes=[],other=[];a.traverse(o=>{if(o.isSkinnedMesh)meshes.push(o);});b.traverse(o=>{if(o.isSkinnedMesh)other.push(o);});
    meshes.forEach((mesh,i)=>assert.equal(mesh.geometry,other[i].geometry));
    if(cls!=='ssh'){assert.equal(meshes[0].material.transparent,false);assert.ok(meshes.some(m=>m.material.transparent&&m.material.side===THREE.DoubleSide));}
    const body=meshes[0],p=body.geometry.attributes.position;
    let head=0,tail=0;
    for(let i=0;i<p.count;i++){if(p.getX(i)>p.getX(head))head=i;if(p.getX(i)<p.getX(tail))tail=i;}
    a.updateMatrixWorld(true);anim.skeleton.update();
    const startHead=body.getVertexPosition(head,new THREE.Vector3()),startTail=body.getVertexPosition(tail,new THREE.Vector3());
    animateFish(anim,.4,.8,.6);a.updateMatrixWorld(true);anim.skeleton.update();
    assert.ok(body.getVertexPosition(head,new THREE.Vector3()).distanceTo(startHead)<1e-6);
    assert.ok(body.getVertexPosition(tail,new THREE.Vector3()).distanceTo(startTail)>.005);
    assert.equal(b.userData.anim.bones[2].rotation.y,0);
    for(const mesh of meshes){
      assert.equal(mesh.skeleton,anim.skeleton);
      assert.ok([...mesh.geometry.attributes.position.array].every(Number.isFinite));
      const w=mesh.geometry.attributes.skinWeight.array;
      for(let i=0;i<w.length;i+=4)assert.ok(Math.abs(w[i]+w[i+1]+w[i+2]+w[i+3]-1)<1e-6);
    }
  }
});
test('shared fish skeleton is disposed once when its flow leaves',()=>{
  const {reef}=setup();reef.applySnapshot({flows:[flow('dispose-rig')]});const c=reef.creatures.get('dispose-rig');
  let calls=0;c.group.userData.anim.skeleton.dispose=()=>calls++;c.dispose(reef.scene);assert.equal(calls,1);
});
test('ray wing skin stays finite and bends on both sides during a swim cycle',()=>{
  const {reef,camera}=setup();reef.applySnapshot({flows:[{...flow('ray'),cls:'mail'}]});
  const c=reef.creatures.get('ray'),a=c.group.userData.anim;
  for(let n=0;n<30;n++)reef.update(1/60,n/60,camera);
  assert.equal(a.style,'ray');assert.ok(Math.abs(a.bones[1].rotation.x)>.001);
  assert.equal(a.bones[1].rotation.x,-a.bones[3].rotation.x);
  c.group.updateMatrixWorld(true);
  c.group.traverse(o=>{if(!o.isSkinnedMesh)return;o.skeleton.update();
    for(let i=0;i<o.geometry.attributes.position.count;i++){
      const v=o.getVertexPosition(i,new THREE.Vector3());assert.ok(v.toArray().every(Number.isFinite));
      const w=o.geometry.attributes.skinWeight;assert.ok(Math.abs(w.getX(i)+w.getY(i)+w.getZ(i)+w.getW(i)-1)<1e-6);
    }
  });
});
