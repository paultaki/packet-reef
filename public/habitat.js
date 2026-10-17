// Deterministic scenery, not traffic. Instanced coral keeps the garden inexpensive.
import * as THREE from 'three';

export function buildHabitat(scene) {
  let seed=47219;
  const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
  const batches=new Map(), dummy=new THREE.Object3D();
  const sphere=new THREE.IcosahedronGeometry(1,3);
  const rock=new THREE.SphereGeometry(1,32,20), colors=[];
  const vertices=rock.attributes.position;
  for(let i=0;i<vertices.count;i++) {
    const x=vertices.getX(i),y=vertices.getY(i),z=vertices.getZ(i);
    const noise=Math.sin(x*9+z*5)*Math.sin(y*11-z*7)*.10+Math.sin(x*21+y*18)*.035;
    vertices.setXYZ(i,x*(1+noise),y*(1+noise),z*(1+noise));
    const shade=.55+.25*(y+1)/2+noise;
    colors.push(shade*.90,shade,shade*.91);
  }
  rock.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));rock.computeVertexNormals();
  const branch=new THREE.CylinderGeometry(.62,1,1,7);
  const palette=[0xd76e43,0xdba144,0x9068ad,0x399c85,0xd9b47a];
  function add(kind,color,p,s,rotation=[0,0,0]) {
    const key=kind+color;
    if(!batches.has(key))batches.set(key,{kind,color,items:[]});
    batches.get(key).items.push({p,s,rotation});
  }
  const up=new THREE.Vector3(0,1,0);
  function twig(a,b,r,color) {
    const direction=new THREE.Vector3().subVectors(b,a);
    dummy.position.copy(a).add(b).multiplyScalar(.5);
    dummy.quaternion.setFromUnitVectors(up,direction.clone().normalize());
    dummy.scale.set(r,direction.length(),r);dummy.updateMatrix();
    const key='branch'+color;
    if(!batches.has(key))batches.set(key,{kind:'branch',color,items:[]});
    batches.get(key).items.push({matrix:dummy.matrix.clone()});
  }
  function coral(x,y,z,size,color) {
    for(let b=0;b<7;b++) {
      const angle=b*2.4+rand(), height=size*(.6+rand()*.5);
      const root=new THREE.Vector3(x,y,z);
      const tip=new THREE.Vector3(x+Math.cos(angle)*size*.5,y+height,z+Math.sin(angle)*size*.5);
      twig(root,tip,size*.08,color);
      for(let k=0;k<3;k++) {
        const start=root.clone().lerp(tip,.35+k*.2);
        const end=start.clone().add(new THREE.Vector3(Math.cos(angle+k)*size*.42,size*.4,Math.sin(angle+k)*size*.42));
        twig(start,end,size*.045,color);
        add('sphere',0xf0cfa8,end.toArray(),[size*.045,size*.07,size*.045]);
      }
    }
  }
  // Two unequal shelves leave a broad sand channel and a clean central stage.
  for(const [cx,cz,radius,height] of [[-22,-7,10,4.5],[23,-15,13,6],[-30,-27,12,7],[34,0,8,3]]) {
    for(let i=0;i<18;i++) {
      const a=rand()*Math.PI*2,r=Math.sqrt(rand())*radius;
      const x=cx+Math.cos(a)*r,z=cz+Math.sin(a)*r;
      const y=-12+(1-r/radius)*height;
      const scale=1.3+rand()*2.4;
      add('rock',0x799589,[x,y,z],[scale,scale*.55,scale*.85],[rand(),rand()*6,rand()]);
      if(i%2===0)coral(x,y+scale*.55,z,1.6+rand()*2.0,palette[i%palette.length]);
      else for(let j=0;j<4;j++) {
        // Overlapping foliose plates, with a pale growing edge.
        const py=y+scale*.58+j*.23, pr=1.0+rand()*1.2;
        add('sphere',palette[(i+1)%palette.length],[x+.2*j,py,z],[pr,.12,pr*.8],[.1,rand()*6,.1]);
        add('sphere',0xe5cbae,[x+.2*j,py-.05,z],[pr*1.025,.06,pr*.82]);
      }
    }
  }
  // Low scattered colonies connect the shelves without obstructing fish.
  for(let i=0;i<35;i++) {
    const x=(rand()-.5)*70,z=-22+rand()*27;
    if(Math.abs(x)<11)continue;
    coral(x,-11.8,z,.4+rand()*.7,palette[i%palette.length]);
  }
  for(const [x,y,z,size,color] of [[-16,-9,-3,4.2,0xc96d5e],[17,-8,-8,4.8,0xc492b9],[-27,-7,-16,5,0xddb06e],[29,-9,3,3.4,0x85b9a0]]) {
    const root=new THREE.Vector3(x,y,z);
    for(let k=0;k<19;k++) {
      const a=-1.25+k/18*2.5;
      const tip=new THREE.Vector3(x+Math.sin(a)*size,y+Math.cos(a)*size,z+Math.sin(k)*.18);
      twig(root,tip,.045,color);
      for(let j=1;j<6;j++) {
        const start=root.clone().lerp(tip,j/6);
        for(const sign of [-1,1]) {
          const end=start.clone().add(new THREE.Vector3(sign*size*.16,size*.13,0));
          twig(start,end,.021,color);
        }
      }
    }
  }
  for(const batch of batches.values()) {
    const material=new THREE.MeshStandardMaterial({color:batch.color,roughness:.86,metalness:0,vertexColors:batch.kind==='rock'});
    material.onBeforeCompile=shader=>{
      shader.vertexShader='varying vec3 vHabitat;\n'+shader.vertexShader;
      shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvHabitat=position;');
      shader.fragmentShader='varying vec3 vHabitat;\n'+shader.fragmentShader;
      shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
        float grain=sin(vHabitat.x*95.0)*sin(vHabitat.z*87.0)*sin(vHabitat.y*73.0);
        diffuseColor.rgb *= .91 + grain*.09;`);
    };
    const mesh=new THREE.InstancedMesh(batch.kind==='branch'?branch:batch.kind==='rock'?rock:sphere,material,batch.items.length);
    batch.items.forEach((item,i)=>{
      if(item.matrix)mesh.setMatrixAt(i,item.matrix);
      else {dummy.position.set(...item.p);dummy.rotation.set(...item.rotation);dummy.scale.set(...item.s);dummy.updateMatrix();mesh.setMatrixAt(i,dummy.matrix);}
    });
    mesh.computeBoundingSphere();scene.add(mesh);
  }
}
