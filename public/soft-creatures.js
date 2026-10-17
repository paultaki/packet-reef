// Continuous skinned appendages. Cached meshes, per-animal skeletons.
import * as THREE from 'three';
const shapes=new Map();
const up=new THREE.Vector3(0,0,1);
function limb(name, points, radius, color, mat, {cups=false, veil=false, opacity=1, phase=0}={}) {
  const curve=new THREE.CatmullRomCurve3(points.map(p=>new THREE.Vector3(...p)));
  const key=name;
  if(!shapes.has(key)) {
    const segments=28, sides=8;
    const tube=new THREE.TubeGeometry(curve,segments,1,sides,false);
    const frames=curve.computeFrenetFrames(segments,false);
    const pos=[], normals=[], colors=[], skinI=[], skinW=[], indices=[...tube.index.array];
    function vertex(v,n,t) {
      pos.push(v.x,v.y,v.z);normals.push(n.x,n.y,n.z);
      const tone=.88+.12*Math.sin(v.x*43+v.y*31)*Math.cos(v.z*27);
      colors.push(tone,tone*.97,tone*.91);
      const bone=Math.min(2,Math.floor(t*3)), blend=Math.min(1,t*3-bone);
      skinI.push(bone,bone+1,0,0);skinW.push(1-blend,blend,0,0);
    }
    for(let i=0;i<=segments;i++) {
      const t=i/segments, center=curve.getPointAt(t);
      const r=radius*Math.pow(1-t,.85)+.006;
      for(let j=0;j<=sides;j++) {
        const a=j/sides*Math.PI*2;
        const n=frames.normals[i].clone().multiplyScalar(Math.cos(a)).addScaledVector(frames.binormals[i],Math.sin(a));
        const offset=n.clone().multiplyScalar(r*(veil?1+.24*Math.sin(i*1.8+j):1));
        if(veil) offset.z*=.25;
        vertex(center.clone().add(offset),n,t);
      }
    }
    // Suckers are part of the same skinned surface, never floating beads.
    if(cups) {
      const ring=new THREE.TorusGeometry(1,.26,5,10);
      for(let k=2;k<22;k++) for(const row of [-1,1]) {
        const t=k/26, fi=Math.round(t*segments), r=radius*Math.pow(1-t,.85)+.006;
        const facing=new THREE.Vector3(0,-1,0);
        const center=curve.getPointAt(t).addScaledVector(facing,r*.88).addScaledVector(frames.binormals[fi],row*r*.40);
        const q=new THREE.Quaternion().setFromUnitVectors(up,facing);
        const start=pos.length/3;
        for(let i=0;i<ring.attributes.position.count;i++) {
          const v=new THREE.Vector3().fromBufferAttribute(ring.attributes.position,i).multiplyScalar(r*.32).applyQuaternion(q).add(center);
          const n=new THREE.Vector3().fromBufferAttribute(ring.attributes.normal,i).applyQuaternion(q);
          vertex(v,n,t);colors.splice(colors.length-3,3,1.2,1.12,1.0);
        }
        for(const index of ring.index.array) indices.push(start+index);
      }
      ring.dispose();
    }
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
    geo.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
    geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    geo.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(skinI,4));
    geo.setAttribute('skinWeight',new THREE.Float32BufferAttribute(skinW,4));
    geo.setIndex(indices);geo.computeVertexNormals();shapes.set(key,geo);tube.dispose();
  }
  const mesh=new THREE.SkinnedMesh(shapes.get(key),mat(color,{vertexColors:true,transparent:opacity<1,opacity,side:THREE.DoubleSide}));
  const bones=[];
  for(let i=0;i<4;i++) {
    const b=new THREE.Bone(), p=curve.getPointAt(i/3);
    if(i) {b.position.copy(p).sub(curve.getPointAt((i-1)/3));bones[i-1].add(b);} else {b.position.copy(p);mesh.add(b);}
    bones.push(b);
  }
  mesh.bind(new THREE.Skeleton(bones));
  // Animated bounds are tiny relative to the reef; avoid stale bind-pose culling.
  mesh.frustumCulled=false;
  mesh.userData.flex={bones,phase};
  return mesh;
}

export function buildSoftCreature(cls,{mat,sculpt,fin,eyes}) {
  const g=new THREE.Group();
  if(cls==='quic') {
    const bell=new THREE.Group();g.add(bell);
    if(!shapes.has('moon-bell')) {
      const geo=new THREE.SphereGeometry(1,64,24,0,Math.PI*2,0,Math.PI*.53);
      const p=geo.attributes.position;
      for(let i=0;i<p.count;i++) {
        const x=p.getX(i), y=p.getY(i), z=p.getZ(i), a=Math.atan2(z,x);
        const scallop=1+.026*Math.cos(a*16)*Math.pow(1-Math.max(0,y),4);
        p.setXYZ(i,x*.95*scallop,y*.38,z*.95*scallop);
      }
      geo.computeVertexNormals();shapes.set('moon-bell',geo);
    }
    bell.add(new THREE.Mesh(shapes.get('moon-bell'),mat(0xcddfe3,{transparent:true,opacity:.53,side:THREE.DoubleSide})));
    // Four soft horseshoe-shaped gonads visible through the shallow bell.
    if(!shapes.has('gonad')) shapes.set('gonad',new THREE.TorusGeometry(.14,.025,8,24,Math.PI*1.65));
    for(let i=0;i<4;i++) {
      const a=i*Math.PI/2, organ=new THREE.Mesh(shapes.get('gonad'),mat(0xd6a8b3,{transparent:true,opacity:.64}));
      organ.rotation.x=Math.PI/2;organ.rotation.z=a;organ.position.set(Math.cos(a)*.23,.10,Math.sin(a)*.23);bell.add(organ);
    }
    const tentacles=[];
    for(let i=0;i<12;i++) {
      const a=i*Math.PI/6,length=.65+(i%4)*.12;
      const arm=limb('jelly-fringe-'+i,[[0,0,0],[.02,-length*.4,.02],[.09,-length*.8,.04],[.15,-length,.10]],.013,0xcadfe2,mat,{opacity:.60,phase:a});
      arm.position.set(Math.cos(a)*.87,-.01,Math.sin(a)*.87);arm.userData.attach=arm.position.clone();tentacles.push(arm);g.add(arm);
    }
    for(let i=0;i<4;i++) {
      const a=i*Math.PI/2;
      const arm=limb('jelly-oral-'+i,[[0,0,0],[.10,-.35,0],[-.08,-.8,.12],[.17,-1.3-i*.08,.16]],.14,0xd8bdcc,mat,{veil:true,opacity:.7,phase:a});
      arm.position.set(Math.cos(a)*.17,0,Math.sin(a)*.17);arm.userData.attach=arm.position.clone();tentacles.push(arm);g.add(arm);
    }
    g.userData.anim={style:'soft-jelly',bell,limbs:tentacles};
  } else if(cls==='udpOther') {
    const mantle=sculpt('squid-v3',[[-.4,.20,.21],[0,.30,.26],[.7,.28,.24],[1.25,.12,.1],[1.5,.004,.004]],0xc69b91);
    g.add(mantle);
    const fins=[];
    for(const side of [-1,1]) {
      const f=fin('squid-v3-fin',[[.1,0],[.55,.40],[.98,.58],[1.4,.04],[.75,.08]],0xcfa89d);
      f.rotation.x=side*Math.PI/2;f.position.z=side*.14;fins.push(f);g.add(f);
    }
    const head=sculpt('squid-v3-head',[[-.78,.1,.14],[-.55,.22,.24],[-.28,.18,.18]],0xc6b6a3);g.add(head);
    eyes(g,-.57,.05,.23,.09);
    const arms=[];
    for(let i=0;i<10;i++) {
      const a=i*Math.PI/4, long=i>=8, length=long?2.3:1.05+(i%3)*.14;
      const arm=limb('squid-v3-arm-'+i,[[0,0,0],[-length*.4,.035,.01],[-length*.8,.08,.035],[-length,.03,.07]],long?.027:.045,0xc6b6a3,mat,{phase:i*.7});
      arm.position.set(-.7,Math.cos(a)*.11,Math.sin(a)*.14);arms.push(arm);g.add(arm);
    }
    g.userData.anim={style:'soft-squid',mantle,fins,limbs:arms};
  } else if(cls==='vpn') {
    const mantle=sculpt('octopus-v3',[[-1.12,.01,.01],[-.8,.37,.31],[-.4,.53,.43],[.03,.37,.34],[.32,.22,.24],[.55,.22,.23],[.7,.06,.10]],0x9c6752);
    mantle.position.y=.26;mantle.rotation.z=-.18;g.add(mantle);
    eyes(g,.52,.32,.23,.075);
    const arms=[];
    for(let i=0;i<8;i++) {
      const a=i*Math.PI/4+.1,length=1.55+.40*Math.sin(i*2.3);
      const arm=limb('octopus-v3-arm-'+i,[[0,0,0],[length*.27,-.25,0],[length*.65,-.48,.05],[length*.92,-.38,.15],[length*.88,-.12,.21]],.13,0x9c6752,mat,{cups:true,phase:i*.8});
      arm.position.set(.36+Math.cos(a)*.21,.02,Math.sin(a)*.23);arm.rotation.y=-a;
      arms.push(arm);g.add(arm);
    }
    // Thin web between the arm bases, tucked under the head.
    if(!shapes.has('octopus-web')) {
      const pos=[],idx=[];
      for(let i=0;i<=64;i++) {const a=i/64*Math.PI*2;for(const r of [.18,.48]) pos.push(.36+Math.cos(a)*r,.02-(r-.18)*.7,Math.sin(a)*r);if(i){const k=i*2;idx.push(k-2,k-1,k,k-1,k+1,k);}}
      const web=new THREE.BufferGeometry();web.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));web.setIndex(idx);web.computeVertexNormals();shapes.set('octopus-web',web);
    }
    g.add(new THREE.Mesh(shapes.get('octopus-web'),mat(0x9c6752,{side:THREE.DoubleSide})));
    g.userData.anim={style:'soft-octopus',mantle,limbs:arms};
  }
  return g;
}

export function animateSoftCreature(anim,t,phase) {
  const beat=t*.95+phase;
  for(const part of anim.limbs) {
    const {bones,phase:p}=part.userData.flex;
    for(let i=1;i<bones.length;i++) {
      bones[i].rotation.z=Math.sin(t*1.1+phase+p-i*.8)*(anim.style==='soft-octopus'?.13:.055);
      bones[i].rotation.x=Math.sin(t*.8+phase+p-i*.6)*.07;
    }
  }
  if(anim.style==='soft-jelly') {
    const squeeze=Math.pow(Math.max(0,Math.sin(beat)),3);
    const w=1-.14*squeeze;
    anim.bell.scale.set(w,1+.22*squeeze,w);
    for(const part of anim.limbs) {part.position.x=part.userData.attach.x*w;part.position.z=part.userData.attach.z*w;}
    return .5+squeeze*.7;
  }
  if(anim.style==='soft-squid') {
    const jet=Math.pow(Math.max(0,Math.sin(beat)),4);
    anim.mantle.scale.y=1-.055*jet;anim.mantle.scale.z=1-.055*jet;
    for(let i=0;i<2;i++)anim.fins[i].rotation.x=(i?1:-1)*Math.PI/2+Math.sin(t*2+phase+i*Math.PI)*.09;
    return .65+jet*.8;
  }
  anim.mantle.scale.y=1+Math.sin(beat)*.025;
  return .75+.1*Math.sin(beat);
}
