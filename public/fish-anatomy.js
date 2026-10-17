// Authored fish anatomy and shared bind-pose geometry, with one rig per animal.
import * as THREE from 'three';
const cache = new Map();
const V = (x,y,z=0) => new THREE.Vector3(x,y,z);

// A membrane is a subdivided fan, not a slab. Alternating rays carry a
// restrained color variation and the outer edge is slightly scalloped.
export function membrane(name, outline, color, mat) {
  const key='membrane:'+name;
  if(!cache.has(key)) {
    const curve=new THREE.CatmullRomCurve3(outline.map(p=>V(...p)),false,'centripetal');
    const pos=[],colors=[],indices=[], rays=40, steps=6;
    const root=V(...outline[0]);
    for(let i=0;i<=rays;i++) {
      const edge=curve.getPoint(i/rays);
      for(let j=0;j<=steps;j++) {
        const t=j/steps, p=root.clone().lerp(edge,t);
        p.z+=Math.sin(Math.PI*t)*.035*Math.sin(i/rays*Math.PI);
        p.y+=Math.sin(i*Math.PI*.55)*.009*t*t;
        pos.push(p.x,p.y,p.z);
        const tone=(i%2?.90:1.10)*(1-.18*t)*(name.startsWith('clown')&&t>.85?.22:1);
        colors.push(tone,tone,tone);
        if(i&&j) {const k=i*(steps+1)+j;indices.push(k,k-1,k-steps-2,k,k-steps-2,k-steps-1);}
      }
    }
    const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
    geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));geo.setIndex(indices);geo.computeVertexNormals();cache.set(key,geo);
  }
  return new THREE.Mesh(cache.get(key),mat(color,{vertexColors:true,side:THREE.DoubleSide,transparent:true,opacity:.86}));
}

export function curvedBody(name, points, radii, color, mat) {
  const key='curve:'+name;
  if(!cache.has(key)) {
    const curve=new THREE.CatmullRomCurve3(points.map(p=>V(...p)));
    const segments=name.includes('seahorse')?96:name.includes('prickle')?3:24;
    const geo=new THREE.TubeGeometry(curve,segments,1,12,false), frames=curve.computeFrenetFrames(segments,false),p=geo.attributes.position;
    for(let i=0;i<=segments;i++) {
      const t=i/segments, f=t*(radii.length-1), a=Math.min(radii.length-2,Math.floor(f)),r=THREE.MathUtils.lerp(radii[a],radii[a+1],f-a);
      const center=curve.getPointAt(t);
      for(let j=0;j<=12;j++) {
        const angle=j/12*Math.PI*2, ridge=1+.07*Math.cos(i*Math.PI*.5);
        const v=center.clone().addScaledVector(frames.normals[i],Math.cos(angle)*r*ridge).addScaledVector(frames.binormals[i],Math.sin(angle)*r*.8);
        p.setXYZ(i*13+j,v.x,v.y,v.z);
      }
    }
    geo.computeVertexNormals();cache.set(key,geo);
  }
  return new THREE.Mesh(cache.get(key),mat(color));
}

// All body pieces use the same spine so markings, eyes and tail remain
// connected. Front half stays steady; bend amplitude grows toward the tail.
export function rigFish(group,{length=2,rate=1,amplitude=1,eel=false}={}) {
  group.updateMatrixWorld(true);
  const meshes=[];group.traverse(o=>{if(o.isMesh&&!o.userData.independentFin)meshes.push(o);});
  const bones=[];
  for(let i=0;i<5;i++) {const b=new THREE.Bone();b.position.x=i?-length/4:.45; if(i)bones[i-1].add(b);else group.add(b);bones.push(b);}
  group.updateMatrixWorld(true);
  const skeleton=new THREE.Skeleton(bones);
  for(const source of meshes) {
    const key='rig:'+source.geometry.uuid+':'+source.matrixWorld.elements.join(',')+':'+length;
    if(!cache.has(key)) {
      const geo=source.geometry.clone().applyMatrix4(source.matrixWorld), p=geo.attributes.position, ids=[],weights=[];
      for(let i=0;i<p.count;i++) {
        const f=THREE.MathUtils.clamp((.45-p.getX(i))/length*4,0,4),a=Math.min(3,Math.floor(f)),t=f-a;
        ids.push(a,a+1,0,0);weights.push(1-t,t,0,0);
      }
      geo.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(ids,4));geo.setAttribute('skinWeight',new THREE.Float32BufferAttribute(weights,4));cache.set(key,geo);
    }
    const mesh=new THREE.SkinnedMesh(cache.get(key),source.material);mesh.bind(skeleton,new THREE.Matrix4());mesh.frustumCulled=false;
    // Picking must include the swept tail rather than a stale bind-pose box.
    mesh.boundingSphere=new THREE.Sphere(V(0,0),length*1.8+2);
    source.removeFromParent();group.add(mesh);
  }
  const fins=group.userData.fins??[];
  group.userData.anim={style:'spine',bones,skeleton,rate,amplitude,eel,fins};
  return group;
}

export function animateFish(a,t,phase,speed,beat=1) {
  const coast=.45+.55*Math.pow(Math.sin(t*.65+phase),2);
  const frequency=(a.eel?3.3:5.4)*a.rate*beat;
  for(let i=1;i<a.bones.length;i++) {
    a.bones[i].rotation.y=Math.sin(t*frequency+phase-i*.72)*(.035+i*.025)*a.amplitude*coast*(.7+speed*.6);
  }
  for(const fin of a.fins) {
    fin.rotation.y=fin.userData.restY+Math.sin(t*frequency*.72+phase+fin.userData.side*.45)*.20;
    fin.rotation.x=fin.userData.restX+Math.sin(t*frequency*.72+phase)*.10;
  }
  return .90+.10*coast;
}

export function buildReefFish(kind,{mat,sculpt,eyes}) {
  const g=new THREE.Group(), fins=[];g.userData.fins=fins;
  const configs={
    tang:{color:0x247fae,h:.50,w:.18,tail:.40,rate:.85},
    clown:{color:0xd87731,h:.37,w:.23,tail:.28,rate:1.05},
    butterfly:{color:0xe5bd43,h:.60,w:.15,tail:.30,rate:.75},
    angel:{color:0xb3c7b5,h:.68,w:.14,tail:.34,rate:.75},
    wrasse:{color:0xa95e83,h:.23,w:.16,tail:.25,rate:1.25},
    mackerel:{color:0x688c96,h:.25,w:.18,tail:.42,rate:1.3},
    tetra:{color:0x53b5bd,h:.19,w:.11,tail:.23,rate:1.8},
    puffer:{color:0xb7a66c,h:.42,w:.35,tail:.25,rate:.8},
  };
  const c=configs[kind],{h,w,color}=c, slim=['wrasse','mackerel','tetra'].includes(kind);
  const body=sculpt(kind,[[ -1.05,.035,.035],[-.82,h*.20,w*.32],[-.55,h*.67,w*.74],[-.12,h,w],[.35,h*.91,w*.96],[.66,h*.61,w*.75],[.85,h*.34,w*.55],[.98,h*.20,w*.36],[1.03,h*.12,w*.22],[1.045,.005,.005]],color);
  g.add(body);
  const fm=(name,p,col=color)=>membrane(kind+'-'+name,p,col,mat);
  if(!['mackerel','tetra','puffer'].includes(kind))g.add(fm('dorsal',[[-.75,h*.29],[-.53,h*1.14],[-.12,h*(kind==='angel'?1.9:1.24)],[.35,h*1.17],[.57,h*.69],[-.1,h*.82]],kind==='tang'?0x18557c:color));
  if(['mackerel','tetra','puffer'].includes(kind)) {
    g.add(fm('small-dorsal',[[.1,h*.8],[-.12,h+.25],[-.38,h*.80],[-.55,h*.45]],color));
    if(kind==='mackerel')g.add(fm('second-dorsal',[[-.58,.14],[-.69,.28],[-.86,.1]],color));
  }
  g.add(fm('anal',[[-.75,-h*.25],[-.44,-h*1.14],[-.05,-h*(kind==='angel'?1.65:1.13)],[.37,-h*.84],[-.1,-h*.7]]));
  const fork=kind==='clown'||kind==='puffer'?-.1:.16;
  g.add(fm('tail',[[-1.02,0],[-1.43,c.tail],[-1.61,c.tail*.9],[-1.45+fork,0],[-1.61,-c.tail*.9],[-1.43,-c.tail],[-1.02,0]],kind==='tang'?0xe4bd45:color));
  for(const side of [-1,1]) {
    const fin=fm('pectoral',[[0,0],[-.12,-.1],[-.48,-.24],[-.48,.02],[-.19,.10],[0,0]],kind==='tang'?0xe0b74e:color);
    fin.position.set(.36,-h*.14,side*w*.88);fin.rotation.x=side*.5;fin.rotation.y=side*.35;
    fin.userData={independentFin:true,restX:fin.rotation.x,restY:fin.rotation.y,side};g.add(fin);fins.push(fin);
    // Operculum follows the flank. Thin curves are surface detail, not beads.
    const line=curvedBody(kind+'-gill-'+side,[[.49,h*.4,side*w*.85],[.40,0,side*w*.98],[.47,-h*.48,side*w*.8]],[.008,.012,.005],0x354c50,mat);g.add(line);
  }
  eyes(g,.79,h*.25,w*.64,slim?.037:.045);
  g.add(curvedBody(kind+'-mouth',[[1.012,-.01,-w*.22],[1.025,-.025,0],[1.012,-.01,w*.22]],[.006,.009,.006],0x384442,mat));
  if(kind==='puffer') {
    // Resting puffer: oval body with small skin prickles, not an inflated ball.
    for(let i=0;i<24;i++) {
      const x=-.4+(i%6)*.16,a=Math.floor(i/6)/4*Math.PI*2;
      const p=V(x,Math.cos(a)*h*.93,Math.sin(a)*w*.95), tip=p.clone().add(V(0,Math.cos(a)*.045,Math.sin(a)*.045));
      g.add(curvedBody('prickle-'+i,[p.toArray(),tip.toArray()],[.013,.001],0xd6c997,mat));
    }
  }
  rigFish(g,{length:2,rate:c.rate,amplitude:kind==='puffer'?.35:slim?1.1:.8});
  if(kind==='tetra') {
    const wrapper=new THREE.Group();g.scale.setScalar(.58);wrapper.add(g);wrapper.userData.anim=g.userData.anim;return wrapper;
  }
  return g;
}
