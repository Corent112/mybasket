import { readDigitalStrokeGraph, reconcileDigitalRoutes, orderDigitalActions } from "./digital-stroke-graph";
import { auditLocalInk, recoverArrivalPasses } from "./terminal-reader";
import { courtToCanonical } from "./court-geometry";
import { ocrLandmarkGlyph } from "./ocr";
import type { AiDiagramAction, AiDiagramObject, AiDiagramPlayer, AiPoint, AiRect } from "./types";

type Blob = AiRect & { pixels: number[]; x: number; y: number };
const distance = (a: AiPoint,b: AiPoint) => Math.hypot(a.x-b.x,a.y-b.y);

function components(mask: Uint8Array, w: number, min: number): Blob[] {
  const result: Blob[]=[];
  for(let i=0;i<mask.length;i++){
    if(!mask[i])continue;
    const pixels=[i];mask[i]=0;
    let x0=w,y0=mask.length/w,x1=0,y1=0,sx=0,sy=0;
    for(let k=0;k<pixels.length;k++){
      const p=pixels[k],x=p%w,y=Math.floor(p/w);
      x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);sx+=x;sy+=y;
      for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){
        const j=p+dy*w+dx;
        if(x+dx>=0&&x+dx<w&&mask[j]){mask[j]=0;pixels.push(j);}
      }
    }
    if(pixels.length>=min)result.push({x0,y0,x1,y1,x:sx/pixels.length,y:sy/pixels.length,pixels});
  }
  return result;
}

const width = (b: AiRect)=>b.x1-b.x0+1;
const height = (b: AiRect)=>b.y1-b.y0+1;
const center = (b: AiRect)=>({x:(b.x0+b.x1)/2,y:(b.y0+b.y1)/2});

function isZigzag(path:AiPoint[],unit:number){
  if(path.length<12)return false;
  let last=0,turns=0;
  const span=Math.max(2,Math.round(path.length/12));
  for(let i=span;i<path.length-span;i++){
    const a=path[i-span],p=path[i],b=path[i+span];
    const length=distance(a,b);
    if(!length)continue;
    const offset=((b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x))/length;
    if(Math.abs(offset)<Math.max(1,unit*.003))continue;
    const side=Math.sign(offset);
    if(last&&last!==side)turns++;
    last=side;
  }
  return turns>=4;
}

function consolidateBurgundyActions(actions: AiDiagramAction[], unit: number, toImage: (point: AiPoint) => AiPoint) {
  const close = (a: AiPoint, b: AiPoint, ratio: number) => distance(toImage(a), toImage(b)) < unit * ratio;
  const score = (action: AiDiagramAction) => (action.confidence ?? .5) +
    (action.source?.startsWith("Trajectoire et terminaison") ? .15 : 0);
  const preferred = [...actions].sort((a,b) => score(b) - score(a));
  const kept: AiDiagramAction[] = [];
  for (const action of preferred) {
    const start = action.from;
    const duplicate = start && action.fromPlayer && kept.some(other => {
      if (other.fromPlayer !== action.fromPlayer || !other.from || !close(action.to, other.to, .065)) return false;
      const sameStart = close(start, other.from, .032);
      if (other.action === action.action) {
        return sameStart || (action.action === "cut" && close(start, other.to, .025) && close(start, action.to, .05));
      }
      return sameStart && action.action === "screen" && other.action === "cut" &&
        !action.source?.startsWith("Trajectoire et terminaison");
    });
    // A cut with no player can be a short fragment traced backwards from
    // the same arrow. Require both ends to meet an independently traced cut.
    const orphanFragment = start && !action.fromPlayer && action.action === "cut" &&
      (action.confidence ?? .5) < .6 && kept.some(other =>
        other.action === "cut" && other.fromPlayer &&
        other.source?.startsWith("Trajectoire et terminaison") &&
        close(start, other.to, .03) &&
        other.points?.some(point => close(action.to, point, .045)));
    if (!duplicate && !orphanFragment) kept.push(action);
  }
  // At a crossing the same screen can be traced in both directions. Keep
  // the direction that continues an independently verified screen, provided
  // the reverse reading has no such predecessor of its own.
  const followsVerifiedScreen = (action: AiDiagramAction) => {
    const start = action.from;
    return action.action === "screen" && start && action.fromPlayer && kept.some(previous =>
      previous !== action && previous.action === "screen" &&
      previous.fromPlayer === action.fromPlayer &&
      previous.source?.startsWith("Trajectoire et terminaison") &&
      close(previous.to, start, .022));
  };
  return actions.filter(action => {
    if (!kept.includes(action)) return false;
    const start = action.from;
    if (action.action !== "screen" || !start || !action.fromPlayer ||
        action.source?.startsWith("Trajectoire et terminaison") || followsVerifiedScreen(action)) return true;
    return !kept.some(other =>
      other !== action && other.fromPlayer !== action.fromPlayer && other.from &&
      followsVerifiedScreen(other) && close(start, other.to, .025) && close(action.to, other.from, .05));
  });
}

/** Flat digital half-courts with a solid blue or burgundy key, wood floor and numbered rings. */
export async function readColoredCourtDiagram(source: HTMLCanvasElement) {
  const canvas=document.createElement("canvas");
  const scale=Math.min(2,900/Math.max(source.width,source.height));
  const w=canvas.width=Math.round(source.width*scale), h=canvas.height=Math.round(source.height*scale);
  const ctx=canvas.getContext("2d",{willReadFrequently:true});
  if(!ctx||w<160||h<130)return null;
  ctx.drawImage(source,0,0,w,h);
  const rgba=ctx.getImageData(0,0,w,h).data;
  const keyMask=new Uint8Array(w*h), burgundyKey=new Uint8Array(w*h), blueRings=new Uint8Array(w*h), rings=new Uint8Array(w*h), ink=new Uint8Array(w*h), ball=new Uint8Array(w*h);
  const floor=new Uint8Array(w*h), white=new Uint8Array(w*h);
  for(let i=0;i<floor.length;i++){
    const r=rgba[4*i],g=rgba[4*i+1],b=rgba[4*i+2];
    if(r<75&&g>r+45&&b>g+25)keyMask[i]=1;
    if(r>=58&&r<=156&&g<78&&r>g+28&&b>g+8&&b<r-10)burgundyKey[i]=1;
    if(r<95&&g<120&&g>r+9&&b>r+17)blueRings[i]=1;
    // The light wood and burgundy court can leave pale blue antialiasing on a numbered ring.
    const softBlueRing=r<153&&g<168&&b<190&&b>=g+5&&g>=r-4;
    if(blueRings[i]||softBlueRing||
      (r<145&&g<150&&b<155&&Math.max(r,g,b)-Math.min(r,g,b)<44))rings[i]=1;
    if(r>152&&r>g+7&&g>b+5&&g>125)floor[i]=1;
    if(!burgundyKey[i]&&((Math.max(r,g,b)<157&&b<=r+24)||(r<34&&g<105&&b<151)))ink[i]=1;
    if(Math.min(r,g,b)>220&&Math.max(r,g,b)-Math.min(r,g,b)<27)white[i]=1;
    if(r>113&&r>g+45&&g>b+16&&g<166)ball[i]=1;
  }
  const keyCandidates=(mask: Uint8Array)=>components(mask,w,Math.max(80,w*h*.025))
    .filter(key=>key.pixels.length>=width(key)*height(key)*.62&&width(key)/height(key)>=.56&&width(key)/height(key)<=1.32)
    .sort((a,b)=>b.pixels.length-a.pixels.length);
  const blueKey=keyCandidates(keyMask)[0];
  const key=blueKey??keyCandidates(burgundyKey)[0];
  if(!key)return null;
  // Keep antialiased black strokes where they cross the blue paint.
  for(let y=key.y0-1;y<=key.y1+1;y++)for(let x=key.x0-1;x<=key.x1+1;x++){
    if(x<0||x>=w||y<0||y>=h)continue;
    const i=y*w+x,r=rgba[i*4],g=rgba[i*4+1],b=rgba[i*4+2];
    if(blueKey&&r<90&&g<112&&b<171)ink[i]=1;
  }
  const rows=new Uint16Array(h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)rows[y]+=floor[y*w+x];
  const y0=rows.findIndex(n=>n>width(key)*1.25);
  const y1=rows.findLastIndex(n=>n>width(key)*1.25);
  if(y0<0||y1-y0<height(key)*1.55||Math.abs(y0-key.y0)>height(key)*.12)return null;
  const cols=new Uint16Array(w);
  for(let y=y0;y<=y1;y++)for(let x=0;x<w;x++)cols[x]+=floor[y*w+x];
  const x0=cols.findIndex(n=>n>(y1-y0)*.20), x1=cols.findLastIndex(n=>n>(y1-y0)*.20);
  const play={x0,y0,x1,y1};
  const unit=x1-x0;
  if(unit<width(key)*2.45||unit>width(key)*(blueKey?4:4.7)||Math.abs(center(key).x-(x0+x1)/2)>unit*.06)return null;
  // The printed margin can contain the inbounder. Measure it from the
  // detected court, leaving the half-court line as the bottom of the drawing.
  const inboundMargin=unit*.12;
  const nearCourt=({x,y}:AiPoint)=>x>=x0-inboundMargin&&x<=x1+inboundMargin&&y>=y0-inboundMargin&&y<=y1;
  const inCourt=({x,y}:AiPoint)=>x>=x0&&x<=x1&&y>=y0&&y<=y1;
  const canonical=(p:AiPoint)=>courtToCanonical({x:(p.x-x0)/unit,y:(p.y-y0)/(y1-y0)},"half");
  const ringMask=blueKey?blueRings:rings;
  const tokens=components(ringMask.slice(),w,Math.max(20,unit*.24)).filter(b=>{
    const bw=width(b),bh=height(b);
    if(bw<unit*.044||bw>unit*.105||bh/bw<.78||bh/bw>1.23||b.pixels.length/(bw*bh)>.42
      ||!nearCourt(center(b))||b.y1>y1+unit*.012)return false;
    const p=center(b),radius=(bw+bh)/4;
    const arcs=new Set<number>();
    for (const i of b.pixels) {
      const dx=i%w-p.x, dy=Math.floor(i/w)-p.y, r=Math.hypot(dx,dy);
      if (r>=radius*.80 && r<=radius*1.15) arcs.add(Math.floor((Math.atan2(dy,dx)+Math.PI)*6/Math.PI)%12);
    }
    if (arcs.size<9) return false;
    let white=0,total=0;
    for(let y=Math.ceil(p.y-radius*.56);y<=p.y+radius*.56;y++)for(let x=Math.ceil(p.x-radius*.56);x<=p.x+radius*.56;x++){
      const i=(y*w+x)*4;
      if(Math.min(rgba[i],rgba[i+1],rgba[i+2])>185)white++;
      total++;
    }
    return white>total*.40;
  });
  // A nearby ball or arrow can join the ring to another component. Use
  // its enclosed white interior to recover the centre in that case.
  for (const interior of components(white,w,Math.max(14,unit*.09))) {
    const bw=width(interior),bh=height(interior),p=center(interior);
    if (bw<unit*.025||bw>unit*.079||bh/bw<.68||bh/bw>1.47
      ||!nearCourt(p)
      ||tokens.some(token=>distance(center(token),p)<unit*.045)) continue;
    const radius=(bw+bh)/4;
    // White can be split in two by the digit or covered by the ball.
    // Fit the dark outline around the white seed before reading the glyph.
    let fit: {x:number;y:number;r:number;score:number} | undefined;
    for(let y=Math.round(p.y-radius*.5);y<=p.y+radius*.5;y++)
      for(let x=Math.round(p.x-radius*.5);x<=p.x+radius*.5;x++)
        for(let r=Math.round(radius);r<=radius*1.6;r++){
          if(r<unit*.025||r>unit*.048)continue;
          let sectors=0;
          for(let j=0;j<24;j++){
            const angle=j*Math.PI/12;
            if([-1,0,1].some(offset=>ringMask[Math.round(y+Math.sin(angle)*(r+offset))*w
              +Math.round(x+Math.cos(angle)*(r+offset))]===1))sectors++;
          }
          const score=sectors-Math.hypot(x-p.x,y-p.y)*.08;
          if(sectors>=19&&(!fit||score>fit.score))fit={x,y,r,score};
        }
    if (!fit) {
      let sectors=0;
      for(let i=0;i<16;i++){
        const angle=i*Math.PI/8;
        if([1,1.12,1.25,1.38,1.51].some(scale=>ringMask[
          Math.round(p.y+Math.sin(angle)*radius*scale)*w+Math.round(p.x+Math.cos(angle)*radius*scale)]===1))sectors++;
      }
      if(sectors>=12)fit={...p,r:Math.round(radius*1.24),score:sectors};
    }
    if(!fit)continue;
    const {x,y,r}=fit;
    if(tokens.some(token=>distance(center(token),{x,y})<unit*.045))continue;
    tokens.push({...interior,x0:x-r,x1:x+r,y0:y-r,y1:y+r});
  }
  // The court is already proven. If some rings are unreadable, keep this
  // crop for review rather than asking the generic scanner to invent players.
  if(tokens.length>20)return {canvas,play,players:[],objects:[],actions:[]};

  // First pass: place the player at the centre of the ring, independently
  // of arrow tips, arrow crossings or the printed number's ink centroid.
  const balls=components(ball,w,Math.max(12,unit*.08)).filter(candidate=>{
    const bw=width(candidate),bh=height(candidate);
    return bw<unit*.072&&bh<unit*.072&&bw>unit*.014&&
      (blueKey||(nearCourt(candidate)&&bw/bh>=.65&&bw/bh<=1.5&&candidate.pixels.length/(bw*bh)>=.56));
  });
  const roster: { player: AiDiagramPlayer; center: AiPoint; radius:number }[]=[];
  for(const token of tokens){
    const p=center(token),radius=(width(token)+height(token))/4;
    const crop=document.createElement("canvas");
    const r=Math.round(radius*.79), glyphWidth=2*r+1;
    const glyphMask=new Uint8Array(glyphWidth*glyphWidth);
    const background: number[] = [];
    for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++){
      if(Math.hypot(dx,dy)>radius*.76||Math.hypot(dx,dy)<radius*.59)continue;
      const i=4*((Math.round(p.y)+dy)*w+Math.round(p.x)+dx);
      background.push(rgba[i+1]);
    }
    background.sort((a,b)=>a-b);
    const greenBackground=background[Math.floor(background.length/2)]??255;
    const lightDigit=greenBackground<135;
    for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++){
      const i=4*((Math.round(p.y)+dy)*w+Math.round(p.x)+dx);
      const contrast=lightDigit
        ? rgba[i+1]>greenBackground+32 && rgba[i]>rgba[i+2]+24
        : rgba[i]<163&&rgba[i+1]<178;
      if(dx*dx+dy*dy<=(radius*.79)**2&&contrast){
        glyphMask[(dy+r)*glyphWidth+dx+r]=1;
      }
    }
    const largest=components(glyphMask,glyphWidth,Math.max(5,r*.45)).sort((a,b)=>b.pixels.length-a.pixels.length)[0];
    let read: Awaited<ReturnType<typeof ocrLandmarkGlyph>>=null;
    const g=crop.getContext("2d");
    if(largest&&g){
      const bw=width(largest),bh=height(largest), z=74/bh;
      crop.width=Math.round(bw*z)+44;crop.height=118;
      g.fillStyle="#fff";g.fillRect(0,0,crop.width,crop.height);
      g.fillStyle="#000";
      for(const i of largest.pixels)g.fillRect(22+(i%glyphWidth-largest.x0)*z,22+(Math.floor(i/glyphWidth)-largest.y0)*z,z+.1,z+.1);
      const word=await ocrLandmarkGlyph(crop,false,true);

      // Read the same digit with its antialiased edges intact. The binary
      // mask locates it, but alone can erase the short stroke that makes a 5.
      g.fillStyle="#fff";
      g.fillRect(0,0,crop.width,crop.height);
      for(let y=largest.y0-1;y<=largest.y1+1;y++)for(let x=largest.x0-1;x<=largest.x1+1;x++){
        const dx=x-r,dy=y-r;
        if(dx*dx+dy*dy>(radius*.80)**2)continue;
        const i=4*((Math.round(p.y)+dy)*w+Math.round(p.x)+dx);
        const red=rgba[i],green=rgba[i+1],blue=rgba[i+2];
        if(!lightDigit&&(green>210||blue+55<red))continue;
        const gray=lightDigit ? Math.round(255-Math.min(255,Math.max(0,green-greenBackground)*2.6))
          : Math.round(Math.min(255,red*1.25));
        g.fillStyle=`rgb(${gray},${gray},${gray})`;
        g.fillRect(22+(x-largest.x0)*z,22+(y-largest.y0)*z,z+.1,z+.1);
      }
      const glyph=await ocrLandmarkGlyph(crop,bw/bh<1.05,true);
      if(word&&glyph&&word.text!==glyph.text){
        const best=word.confidence>=glyph.confidence?word:glyph;
        if(best.confidence>=.85&&Math.abs(word.confidence-glyph.confidence)>=.22)read=best;
      }else{
        read=glyph&&glyph.confidence>(word?.confidence??0)?glyph:word;
      }
      // The digit 1 is a narrow vertical stem; disambiguate it from a 4
      // when compression changes the OCR result.
      const columns=new Uint16Array(bw);
      for(const i of largest.pixels)columns[i%glyphWidth-largest.x0]++;
      if(bw/bh<.55&&columns.some(count=>count>bh*.74)) read={text:"1",confidence:.80};
    }
    // A printed digit can contain a tiny break (notably 5). The largest
    // connected component may omit its top stroke. Read the whole interior
    // again, keeping the original antialiasing and excluding the ring.
    if((!read||read.confidence<.72)&&g){
      const span=Math.round(radius*.70),zoom=4;
      crop.width=crop.height=(span*2+1)*zoom+24;
      g.fillStyle="#fff";g.fillRect(0,0,crop.width,crop.height);
      for(let dy=-span;dy<=span;dy++)for(let dx=-span;dx<=span;dx++){
        if(Math.hypot(dx,dy)>radius*.72)continue;
        const i=4*((Math.round(p.y)+dy)*w+Math.round(p.x)+dx);
        const gray=Math.min(255,Math.max(0,lightDigit?
          255-Math.max(0,rgba[i+1]-greenBackground)*2.6:rgba[i]*1.12));
        g.fillStyle=`rgb(${Math.round(gray)},${Math.round(gray)},${Math.round(gray)})`;
        g.fillRect(12+(dx+span)*zoom,12+(dy+span)*zoom,zoom,zoom);
      }
      const fallback=await ocrLandmarkGlyph(crop,true,true);
      if(fallback&&fallback.confidence>=.72)read=fallback;
    }
    const n=roster.length+1;
    const numbered=!!read&&read.confidence>=.72;
    roster.push({center:p,radius,player:{key:`ring-${n}`,label:numbered ? read!.text : "",...canonical(p),team:"att",
      type:numbered?"attacker":"unknown",typeConfidence:numbered ? .94 : .35,labelConfident:numbered,confidence:.94,
      source:"Centre du cercle numéroté détecté"}});
  }
  const objects: AiDiagramObject[]=[];
  for (const ball of balls) {
    if(!nearCourt(ball)||width(ball)/height(ball)<.65||width(ball)/height(ball)>1.5)continue;
    const candidates=roster.flatMap(item=>{
      const gap=distance(item.center,ball);
      return gap<=item.radius*1.45+Math.max(width(ball),height(ball))/2 ? [{item,gap}] : [];
    }).sort((a,b)=>a.gap-b.gap);
    const [closest,second]=candidates;
    if(closest&&(blueKey||!second||second.gap-closest.gap>closest.item.radius*.25))closest.item.player.hasBall=true;
    else if(inCourt(ball))objects.push({kind:"ball",...canonical(ball),confidence:.87,source:"Ballon orange détecté"});
  }
  // Second pass: remove marker ink before analysing continuous, dashed and
  // T-ended lines, so a player cannot be mistaken for a point on a trajectory.
  const outside=roster.filter(({center})=>!inCourt(center));
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x;
    if(!ink[i])continue;
    const p={x,y};
    const inboundInk=!inCourt(p)&&nearCourt(p)&&outside.some(({center})=>
      (y<y0 ? center.y<y0&&Math.abs(x-center.x)<inboundMargin
        : (x<x0 ? center.x<x0 : center.x>x1)&&Math.abs(y-center.y)<inboundMargin));
    if((!inCourt(p)&&!inboundInk)||balls.some(ball=>distance(ball,p)<Math.max(width(ball),height(ball))*.52)
      ||roster.some(({center,radius})=>(center.x-x)**2+(center.y-y)**2<(radius*1.08)**2))ink[i]=0;
  }
  const traces=components(ink.slice(),w,Math.max(6,Math.round(unit*.013)));
  const dot=(i:number)=>({x:i%w,y:Math.floor(i/w)});
  const traceBounds=(blob:Blob)=>Math.hypot(width(blob),height(blob));
  const head=(blob:Blob,origin?:AiPoint,minDistance=0)=>{
    let peak=0,p:AiPoint=blob;
    for(const i of blob.pixels){
      if(origin&&distance(dot(i),origin)<minDistance)continue;
      const count=ink[i-1]+ink[i+1]+ink[i-w]+ink[i+w]+ink[i-2]+ink[i+2]+ink[i-2*w]+ink[i+2*w]
        +ink[i-w-1]+ink[i-w+1]+ink[i+w-1]+ink[i+w+1];
      if(count>peak){peak=count;p=dot(i);}
    }
    return {p,peak};
  };
  // A marker can hide the middle of a stroke. Reconnect only opposite
  // fragments whose local directions agree with the gap through the ring.
  for(const {center:marker,radius} of roster){
    const contacts=traces.filter(blob=>traceBounds(blob)>unit*.105).flatMap(blob=>{
      const points=blob.pixels.map(dot);
      const entry=points.reduce((best,p)=>distance(p,marker)<distance(best,marker)?p:best);
      if(distance(entry,marker)>radius+unit*.013)return [];
      const shaft=points.filter(p=>distance(p,entry)>radius*.55&&distance(p,entry)<radius*1.25);
      if(shaft.length<4)return [];
      const tangent={x:shaft.reduce((sum,p)=>sum+p.x-entry.x,0)/shaft.length,
        y:shaft.reduce((sum,p)=>sum+p.y-entry.y,0)/shaft.length};
      return [{blob,entry,tangent}];
    });
    const pairs=contacts.flatMap((a,i)=>contacts.slice(i+1).flatMap(b=>{
      const dx=b.entry.x-a.entry.x,dy=b.entry.y-a.entry.y,len=Math.hypot(dx,dy);
      if(len<radius*1.35||len>radius*2.9)return [];
      const alignment=(v:AiPoint)=>(v.x*dx+v.y*dy)/(Math.hypot(v.x,v.y)*len||1);
      const score=Math.min(-alignment(a.tangent),alignment(b.tangent));
      return score>.78?[{a,b,score,len}]:[];
    })).sort((a,b)=>b.score-a.score);
    const pair=pairs[0];
    if(!pair||(pairs[1]&&pair.score-pairs[1].score<.09))continue;
    const {a,b,len}=pair;
    const pixels=[...a.blob.pixels,...b.blob.pixels];
    for(let i=1;i<len;i++){
      const t=i/len;
      pixels.push(Math.round(a.entry.y+(b.entry.y-a.entry.y)*t)*w+Math.round(a.entry.x+(b.entry.x-a.entry.x)*t));
    }
    traces.splice(traces.indexOf(a.blob),1);
    traces.splice(traces.indexOf(b.blob),1);
    traces.push({...a.blob,pixels,x0:Math.min(a.blob.x0,b.blob.x0),y0:Math.min(a.blob.y0,b.blob.y0),
      x1:Math.max(a.blob.x1,b.blob.x1),y1:Math.max(a.blob.y1,b.blob.y1)});
  }
  const followStroke=(blob:Blob,tip:AiPoint,origin?:AiPoint,followBends=false)=>{
    const pixels=new Set(blob.pixels);
    const seed=Math.round(tip.y)*w+Math.round(tip.x);
    const parents=new Map([[seed,seed]]);
    const queue=[seed];
    let start=seed;
    for(let k=0;k<queue.length;k++){
      const i=queue[k], p=dot(i);
      if(origin ? distance(p,origin)<distance(dot(start),origin) : distance(p,tip)>distance(dot(start),tip))start=i;
      for(const dy of [-1,0,1])for(const dx of [-1,0,1]){
        if(p.x+dx<0||p.x+dx>=w)continue;
        const next=i+dy*w+dx;
        if(!pixels.has(next)||parents.has(next))continue;
        parents.set(next,i);
        queue.push(next);
      }
    }
    if(followBends&&!origin)start=queue[queue.length-1];
    const path:AiPoint[]=[];
    for(let i=start;i!==seed;i=parents.get(i)!)path.push(dot(i));
    return path;
  };
  const sampleStroke=(path:AiPoint[])=>{
    const step=Math.max(1,Math.ceil(path.length/72));
    return path.filter((_,i)=>i%step===0).map((_,i)=>{
      const index=i*step;
      const nearby=path.slice(Math.max(0,index-1),index+2);
      return {x:nearby.reduce((sum,p)=>sum+p.x,0)/nearby.length,y:nearby.reduce((sum,p)=>sum+p.y,0)/nearby.length};
    });
  };
  const screenBreak=(path:AiPoint[],blob:Blob,terminal=false)=>{
    const pixels=new Set(blob.pixels);
    const reach=Math.max(3,Math.round(unit*(terminal?.012:.009)));
    const first=terminal?Math.max(reach,path.length-reach*3):reach*2;
    const last=terminal?path.length:path.length-reach*2;
    for(let i=first;i<last;i++){
      const a=path[i-reach],p=path[i],b=path[Math.min(path.length-1,i+reach)];
      const directions=[{x:p.x-a.x,y:p.y-a.y},{x:b.x-p.x,y:b.y-p.y}];
      for(const {x:dx,y:dy} of directions){
        const length=Math.hypot(dx,dy);
        if(length<reach*.65)continue;
        const nx=-dy/length,ny=dx/length;
        const hasBar=(side:number)=>{
          for(let j=2;j<=reach;j++){
            const x=Math.round(p.x+side*j*nx),y=Math.round(p.y+side*j*ny);
            if(![-1,0,1].some(offset=>pixels.has(y*w+x+offset)||pixels.has((y+offset)*w+x)))return false;
          }
          return true;
        };
        if(!hasBar(-1)||!hasBar(1))continue;
        // A line crossing the shaft continues beyond a short terminal bar.
        // Keep looking when either arm is itself part of a longer stroke.
        const armContinues=(side:number)=>{
          const outer=reach+Math.max(4,Math.round(reach*.75));
          for(let j=reach+2;j<=outer;j++){
            const x=Math.round(p.x+side*j*nx),y=Math.round(p.y+side*j*ny);
            if(![-1,0,1].some(offset=>pixels.has(y*w+x+offset)||pixels.has((y+offset)*w+x)))return false;
          }
          return true;
        };
        // Never mark an interior crossing as a screen if the incoming
        // shaft continues straight beyond the bar.
        const forward=(j:number)=>pixels.has(Math.round(p.y+dy/length*j)*w+Math.round(p.x+dx/length*j));
        const span=Math.max(4,Math.round(reach*.9));
        const forwardHits=Array.from({length:span},(_,k)=>forward(reach+k+1)).filter(Boolean).length;
        if(forwardHits>=span*.7)continue;
        if(!armContinues(-1)&&!armContinues(1))return i;
      }
    }
    return -1;
  };
  const actions:AiDiagramAction[]=[];
  const used=new Set<Blob>();
  const outsideRuns:{trace:Blob;path:AiPoint[]}[]=[];
  const owner=(blob:Blob)=>{
    const ranked=roster.map(item=>({item,gap:blob.pixels.reduce((gap,i)=>Math.min(gap,distance(dot(i),item.center)),Infinity)-item.radius}))
      .sort((a,b)=>a.gap-b.gap);
    return ranked[0]?.gap<unit*.026 && (!ranked[1]||ranked[1].gap-ranked[0].gap>unit*.018)?ranked[0].item:undefined;
  };
  for(const trace of traces.filter(b=>traceBounds(b)>unit*.043&&b.pixels.length>unit*.062)){
    const {p:tip,peak}=head(trace);
    if(traceBounds(trace)>unit*.13&&peak>=9){
      // A shared stroke can contain two screen branches and one continuous
      // run. Use the detached arrow end and keep each screen up to its bar.
      const contacts=roster.filter(item=>trace.pixels.some(i=>distance(dot(i),item.center)<item.radius+unit*.012));
      if(contacts.length>=3){
        const inkPoints=trace.pixels.map(dot);
        const extremes=[
          (p:AiPoint)=>p.x, (p:AiPoint)=>-p.x, (p:AiPoint)=>p.y, (p:AiPoint)=>-p.y,
        ].map(axis=>inkPoints.reduce((best,p)=>axis(p)>axis(best)?p:best));
        const gap=(p:AiPoint)=>Math.min(...contacts.map(item=>distance(p,item.center)-item.radius));
        const arrow=extremes.filter(p=>gap(p)>unit*.08)
          .sort((a,b)=>gap(b)-gap(a))[0];
        if(arrow){
          const routes=contacts.flatMap(item=>{
            const path=followStroke(trace,arrow,item.center);
            if(path.length<20||distance(path[0],item.center)>item.radius+unit*.012)return [];
            const bar=screenBreak(path,trace);
            const stop=bar>=0?path[bar]:undefined;
            return [{item,path,stop,bar}];
          });
          const straight=routes.filter(({path})=>{
            const start=path[0];
            const dx=arrow.x-start.x,dy=arrow.y-start.y,length=distance(start,arrow);
            return length>unit*.17&&path.every(p=>Math.abs((p.y-start.y)*dx-(p.x-start.x)*dy)/length<unit*.013);
          });
          if(straight.length===1&&head({...trace,pixels:trace.pixels.filter(i=>distance(dot(i),arrow)<unit*.022)}).peak>=9){
            const {item,path}=straight[0];
            const from=item.player,to=canonical(arrow);
            actions.push({action:"cut",from,to,fromPlayer:from.key,points:[from,...sampleStroke(path).map(canonical),to],
              confidence:.82,source:"Déplacement rectiligne traversant un autre trait"});
            used.add(trace);
            continue;
          }
          const runs=routes.filter(route=>!route.stop);
          const screens=routes.filter(route=>route.stop);
          if(runs.length===1&&screens.length>=2&&head({...trace,pixels:trace.pixels.filter(i=>distance(dot(i),arrow)<unit*.022)}).peak>=9){
            for(const route of screens){
              const from=route.item.player,to=canonical(route.stop!);
              actions.push({action:"screen",from,to,fromPlayer:from.key,
                points:[from,...sampleStroke(route.path.slice(0,route.bar)).map(canonical),to],
                confidence:.78,source:"Écran : branche distincte terminée par une barre"});
            }
            const {item,path}=runs[0];
            const from=item.player,to=canonical(arrow);
            actions.push({action:"cut",from,to,fromPlayer:from.key,points:[from,...sampleStroke(path).map(canonical),to],
              confidence:.78,source:"Déplacement continu à travers les écrans"});
            used.add(trace);
            continue;
          }
        }
      }
      let shaft=followStroke(trace,tip);
      if(!shaft.length)continue;
      let endpoint=tip;
      const distanceToPlayer=(point:AiPoint)=>Math.min(...roster.map(item=>distance(point,item.center)-item.radius));
      if(distanceToPlayer(tip)>unit*.04){
        const bent=followStroke(trace,tip,undefined,true);
        if(bent.length&&distanceToPlayer(bent[0])<unit*.035
          &&distanceToPlayer(bent[0])+unit*.012<distanceToPlayer(shaft[0]))shaft=bent;
      }
      if(distanceToPlayer(tip)+unit*.025<distanceToPlayer(shaft[0])){
        endpoint=shaft[0];
        const contacts=roster.flatMap(item=>{
          const path=followStroke(trace,endpoint,item.center);
          const gap=path.length?distance(path[0],item.center)-item.radius:Infinity;
          return gap<unit*.025?[{path,gap}]:[];
        }).sort((a,b)=>a.gap-b.gap);
        shaft=contacts.length===1?contacts[0].path:followStroke(trace,endpoint,tip);
      }
      // For a returning cut, the thick bend can look denser than the arrow.
      // Follow the stroke from its player to the far end along the ink.
      const bentFrom=roster.filter(item=>distance(shaft[0],item.center)<item.radius+unit*.025)
        .sort((a,b)=>distance(shaft[0],a.center)-distance(shaft[0],b.center))[0];
      let returningCut=false;
      if(bentFrom&&!isZigzag(shaft,unit)){
        const reverse=followStroke(trace,shaft[0],undefined,true);
        const end=reverse[0];
        const length=reverse.slice(1).reduce((sum,p,i)=>sum+distance(p,reverse[i]),0);
        if(end&&distance(end,shaft[0])>unit*.075&&length>distance(end,shaft[0])*1.65
          &&distanceToPlayer(end)>unit*.035
          &&head({...trace,pixels:trace.pixels.filter(i=>distance(dot(i),end)<unit*.022)}).peak>=9){
          endpoint=end;
          shaft=followStroke(trace,end,shaft[0]);
          returningCut=true;
        }
      }
      const nearBall=(point:AiPoint)=>Math.min(...balls.map(ball=>distance(point,ball)));
      if(isZigzag(shaft,unit)&&nearBall(endpoint)+unit*.02<nearBall(shaft[0])){
        const priorEndpoint=endpoint;
        endpoint=shaft[0];
        shaft=followStroke(trace,endpoint,priorEndpoint);
      }
      const sideline=outside.flatMap(item=>{
        const path=followStroke(trace,endpoint,item.center);
        if(path.length<unit*.22||distance(path[0],item.center)>item.radius+unit*.015)return [];
        const step=Math.round(unit*.025);
        for(let i=step;i+step<path.length;i+=3){
          const a=path[i-step],p=path[i],b=path[i+step];
          const cosine=((p.x-a.x)*(b.x-p.x)+(p.y-a.y)*(b.y-p.y))/(distance(a,p)*distance(p,b)||1);
          if(cosine<.65)return [];
        }
        return [{item,path}];
      });
      if(sideline.length===1&&head({...trace,pixels:trace.pixels.filter(i=>distance(dot(i),endpoint)<unit*.024)}).peak>=9){
        const {item,path}=sideline[0];
        const from=item.player,to=canonical(endpoint);
        actions.push({action:isZigzag(path,unit)?"dribble":"cut",from,to,fromPlayer:from.key,
          points:[from,...sampleStroke(path).map(canonical),to],confidence:.84,source:"Déplacement suivi depuis l’extérieur du terrain"});
        outsideRuns.push({trace,path:[...path,endpoint]});
        used.add(trace);
        continue;
      }
      const screenApproaches=(returningCut||isZigzag(shaft,unit)?[]:roster).flatMap(item=>{
        const path=followStroke(trace,endpoint,item.center);
        const start=path[0];
        if(!start||distance(start,item.center)>item.radius+unit*.025)return [];
        const bar=screenBreak(path,trace);
        if(bar<0||distance(path[bar],endpoint)<unit*.075)return [];
        const end=path[bar],length=distance(start,end);
        const travel=path.slice(1,bar+1).reduce((sum,p,i)=>sum+distance(p,path[i]),0);
        return [{path,bar,item,score:travel/Math.max(1,length)}];
      }).sort((a,b)=>a.score-b.score);
      const approach=screenApproaches[0];
      const ambiguousApproach=Boolean(approach&&screenApproaches[1]&&screenApproaches[1].score-approach.score<=.012);
      if(approach)shaft=approach.path;
      const origin=shaft[0];
      const candidates=roster.map(item=>({item,gap:distance(origin,item.center)-item.radius}))
        .sort((a,b)=>a.gap-b.gap);
      const ballHandler=isZigzag(shaft,unit)&&nearBall(origin)<unit*.145
        ? roster.find(item=>item.player.hasBall&&distance(item.center,origin)<unit*.17):undefined;
      const source=ballHandler??approach?.item??(candidates[0]?.gap<unit*.055&&(!candidates[1]||candidates[1].gap-candidates[0].gap>unit*.018)
        ?candidates[0].item:undefined);
      if(source&&!approach&&!ballHandler){
        const interior=shaft[Math.min(shaft.length-1,Math.round(unit*.045))];
        const dx=interior.x-origin.x,dy=interior.y-origin.y;
        const radialLength=distance(origin,source.center);
        const vectorLength=distance(origin,interior);
        const departureCosine=((origin.x-source.center.x)*dx+(origin.y-source.center.y)*dy)/(radialLength*vectorLength||1);
        // A stroke grazing the edge of a marker can belong to a different
        // player. Look for its aligned continuation on the other side.
        if(radialLength>source.radius*.85&&departureCosine<.32){
          const recovered=traces.filter(blob=>blob!==trace).flatMap(blob=>{
            const reach=unit*.045;
            if(origin.x<blob.x0-reach||origin.x>blob.x1+reach||origin.y<blob.y0-reach||origin.y>blob.y1+reach)return [];
            const options=blob.pixels.map(dot).filter(point=>{
              const gap=distance(point,origin);
              return gap>unit*.007&&gap<reach
                &&((origin.x-point.x)*dx+(origin.y-point.y)*dy)/(gap*vectorLength||1)>.85;
            }).sort((a,b)=>distance(a,origin)-distance(b,origin));
            const bridge=options[0];
            if(!bridge)return [];
            return roster.filter(item=>item!==source).flatMap(item=>{
              const path=followStroke(blob,bridge,item.center);
              if(path.length<unit*.06||distance(path[0],item.center)>item.radius+unit*.026)return [];
              const step=Math.max(5,Math.round(unit*.02));
              const joined=[...path,bridge,...shaft];
              const smooth=joined.every((point,i)=>{
                if(i<step||i+step>=joined.length)return true;
                const a=joined[i-step],b=joined[i+step];
                const length=distance(a,point)*distance(point,b);
                return length>0&&((point.x-a.x)*(b.x-point.x)+(point.y-a.y)*(b.y-point.y))/length>.54;
              });
              return smooth?[{item,joined}]:[];
            });
          });
          if(recovered.length===1){
            const from=recovered[0].item.player,to=canonical(endpoint);
            actions.push({action:"cut",from,to,fromPlayer:from.key,points:[from,...sampleStroke(recovered[0].joined).map(canonical),to],
              confidence:.78,source:"Déplacement continu reconstitué au bord d’un joueur"});
            used.add(trace);
            continue;
          }
        }
      }
      if(distance(origin,endpoint)<unit*.075)continue;
      let terminalPoint: AiPoint | undefined;
      let terminal=returningCut||approach||isZigzag(shaft,unit) ? -1 : screenBreak([...shaft,endpoint],trace,true);
      if(!returningCut&&!approach&&terminal<0&&source&&!isZigzag(shaft,unit)){
        // The graph can finish at one end of the screen bar. Measure the
        // approach before it turns onto the bar, then look across that axis.
        const reach=Math.max(5,Math.round(unit*.015));
        const points=trace.pixels.map(dot).filter(p=>distance(p,endpoint)<unit*.045);
        for(let i=Math.max(reach,shaft.length-2*reach);i<shaft.length;i++){
          const p=shaft[i],a=shaft[i-reach];
          const length=distance(a,p);
          if(length<reach*.7)continue;
          const dx=(p.x-a.x)/length,dy=(p.y-a.y)/length;
          // Test across the extrapolated shaft, since the shortest pixel
          // path can turn onto one side before it reaches the bar centre.
          for(let ahead=0;ahead<=Math.round(unit*.013);ahead++){
            const center={x:p.x+dx*ahead,y:p.y+dy*ahead};
            const continuesPastBar=points.some(q=>{
              const x=q.x-center.x,y=q.y-center.y;
              return x*dx+y*dy>reach && Math.abs(y*dx-x*dy)<2;
            });
            if(continuesPastBar)continue;
            const across=points.filter(q=>Math.abs((q.x-center.x)*dx+(q.y-center.y)*dy)<1.25)
              .map(q=>(q.y-center.y)*dx-(q.x-center.x)*dy);
            if(across.length>=8&&Math.min(...across)<-unit*.009&&Math.max(...across)>unit*.009
              &&Math.max(...across)-Math.min(...across)>unit*.026){
              terminal=i;
              terminalPoint=center;
              break;
            }
          }
          if(terminal>=0)break;
        }
      }
      const from=source?.player??canonical(origin),to=canonical(terminal<0?endpoint:terminalPoint??shaft[terminal]??endpoint);
      const stroke=sampleStroke(terminal<0?shaft:shaft.slice(0,terminal));
      const kind=returningCut||approach ? "cut" : ballHandler || isZigzag(shaft,unit) ? "dribble" : terminal>=0 ? "screen" : "cut";
      // An internal intersection on a route to an arrowhead is not an
      // endpoint. Only split if a separate player-to-bar approach was found.
      const bar=approach?.bar??-1;
      const split=bar>=0&&distance(shaft[bar],endpoint)>=unit*.075 ? bar : -1;
      const departure=split<0 ? from : canonical(shaft[split]);
      if(split>=0){
        actions.push({action:"screen",from,to:departure,fromPlayer:source?.player.key,
          points:[from,...sampleStroke(shaft.slice(0,split)).map(canonical),departure],
          confidence:source ? .79 : .47,source:"Écran : fin du tracé à la barre"});
      }
      if(split>=0&&source){
        const stop=shaft[split];
        const other=roster.filter(item=>item!==source&&distance(item.center,stop)<item.radius+unit*.045);
        const span=distance(source.center,stop);
        if(other.length===1&&span>unit*.17){
          const dx=(stop.x-source.center.x)/span,dy=(stop.y-source.center.y)/span;
          const opposite=other[0];
          if((opposite.center.x-stop.x)*dx+(opposite.center.y-stop.y)*dy>0){
            // Use the shaft just before the bar to remove the screen. The
            // point on the bar itself can be several pixels off its axis.
            const axisStart=shaft[Math.floor(split*.5)];
            const axisEnd=shaft[Math.max(Math.floor(split*.5)+1,split-Math.round(unit*.016))];
            const axisLength=distance(axisStart,axisEnd)||1;
            const sx=(axisEnd.x-axisStart.x)/axisLength,sy=(axisEnd.y-axisStart.y)/axisLength;
            const separate=new Uint8Array(ink.length);
            const left=Math.max(x0,trace.x0-8),right=Math.min(x1,trace.x1+8);
            const top=Math.max(y0,trace.y0-8),bottom=Math.min(y1,trace.y1+8);
            for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++){
              const i=y*w+x,side=(y-axisEnd.y)*sx-(x-axisEnd.x)*sy;
              const offset=(x-stop.x)*dx+(y-stop.y)*dy;
              if(offset<=0&&Math.abs(side)<unit*.006)continue;
              const weakInk=rgba[i*4]<90&&rgba[i*4+1]<133&&rgba[i*4+2]<180
                &&roster.every(item=>distance(item.center,{x,y})>item.radius*1.08);
              if(ink[i]||weakInk)separate[i]=1;
            }
            // Antialiasing across the painted markings can interrupt an
            // otherwise continuous stroke by a handful of pixels.
            const bridge=separate.slice();
            for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++){
              if(!separate[y*w+x])continue;
              for(let step=2;step<=Math.max(3,Math.round(unit*.009));step++){
                const tx=Math.round(x+sx*step),ty=Math.round(y+sy*step);
                const end=[0,-1,1].map(n=>({x:Math.round(tx-sy*n),y:Math.round(ty+sx*n)}))
                  .find(p=>p.x>=left&&p.x<=right&&p.y>=top&&p.y<=bottom&&separate[p.y*w+p.x]);
                if(!end)continue;
                for(let j=1;j<step;j++){
                  const px=Math.round(x+(end.x-x)*j/step),py=Math.round(y+(end.y-y)*j/step);
                  bridge[py*w+px]=1;
                }
                break;
              }
            }
            const paths=components(bridge,w,Math.round(unit*.04)).flatMap(blob=>{
              const tip=blob.pixels.map(dot).filter(point=>distance(point,source.center)>source.radius+unit*.007)
                .sort((a,b)=>(a.x-b.x)*dx+(a.y-b.y)*dy)[0];
              if(!tip)return [];
              const path=followStroke(blob,tip,opposite.center);
              return path.length>unit*.15&&distance(path[0],opposite.center)<opposite.radius+unit*.045
                &&head({...blob,pixels:blob.pixels.filter(i=>distance(dot(i),tip)<unit*.024)}).peak>=8?[{tip,path}]:[];
            });
            if(paths.length===1){
              const from=opposite.player,to=canonical(paths[0].tip);
              actions.push({action:"cut",from,to,fromPlayer:from.key,
                points:[from,...sampleStroke(paths[0].path).map(canonical),to],
                confidence:distance(paths[0].tip,source.center)<unit*.075?.78:.47,source:"Flèche distincte croisant un écran"});
              used.add(trace);
              continue;
            }
            // The bar is close to another player and the remaining ink
            // reverses direction. Keep the screen, and let the coach assign
            // the crossing arrow when we cannot isolate its starting stroke.
            if((endpoint.x-stop.x)*dx+(endpoint.y-stop.y)*dy<-unit*.04){
              actions.push({action:"cut",from:departure,to,points:[departure,...sampleStroke(shaft.slice(split+1)).map(canonical),to],
                confidence:.47,source:"Flèche croisant un écran : joueur et arrivée à vérifier"});
              used.add(trace);
              continue;
            }
          }
        }
      }
      const remainder=split<0 ? stroke : sampleStroke(shaft.slice(split+1));
      const points=[departure,...remainder.map(canonical),to];
      actions.push({action:kind,from:departure,to,points,fromPlayer:source?.player.key,confidence:source && !ambiguousApproach ? .84 : .47,
        source:kind==="dribble" ? "Dribble : oscillations et pointe de flèche" : kind==="screen" ? "Écran : barre perpendiculaire au tracé" : "Trajet continu et pointe de flèche"});
      if(split>=0){
        // A second arrow can touch the same screen bar. Search the ink left
        // outside the two recorded shafts and keep it as a review proposal.
        const occupied=new Set<number>();
        const clearance=Math.max(2,Math.round(unit*.008));
        for(const point of shaft)for(let dy=-clearance;dy<=clearance;dy++)for(let dx=-clearance;dx<=clearance;dx++){
          const x=point.x+dx;
          if(x>=0&&x<w)occupied.add((point.y+dy)*w+x);
        }
        const remaining=new Uint8Array(ink.length);
        for(const i of trace.pixels)if(!occupied.has(i))remaining[i]=1;
        for(const branch of components(remaining,w,Math.round(unit*.095))){
          if(traceBounds(branch)<unit*.12)continue;
          const {p:tip,peak}=head(branch,shaft[split],unit*.07);
          if(peak<7||distance(tip,endpoint)<unit*.08)continue;
          const path=followStroke(branch,tip,shaft[split]);
          if(!path.length||distance(path[0],shaft[split])>unit*.22||distance(path[0],tip)<unit*.10)continue;
          const to=canonical(tip);
          const nearby=roster.filter(item=>item!==source)
            .map(item=>({item,gap:distance(item.center,path[0])-item.radius})).sort((a,b)=>a.gap-b.gap);
          const starter=nearby[0]?.gap<unit*.064&&(!nearby[1]||nearby[1].gap-nearby[0].gap>unit*.026)
            ? nearby[0].item.player : undefined;
          const from=starter??canonical(path[0]);
          actions.push({action:"cut",from,to,fromPlayer:starter?.key,points:[from,...sampleStroke(path).map(canonical),to],
            confidence:.47,source:"Deuxième flèche près de l’écran : départ à vérifier"});
        }
      }
      used.add(trace);
    }else if(traceBounds(trace)<unit*.115){
      const source=owner(trace);
      if(!source)continue;
      const origin=source.center;
      if(source.player.hasBall&&balls.some(ball=>distance(ball,trace)<unit*.04))continue;
      const far=trace.pixels.map(dot).sort((a,b)=>distance(b,origin)-distance(a,origin))[0];
      const length=distance(far,origin), ux=(far.x-origin.x)/length,uy=(far.y-origin.y)/length;
      const projected=trace.pixels.map(dot).map(p=>({p,t:(p.x-origin.x)*ux+(p.y-origin.y)*uy,s:(p.y-origin.y)*ux-(p.x-origin.x)*uy}));
      const max=Math.max(...projected.map(p=>p.t));
      const end=projected.filter(p=>p.t>max-unit*.017);
      const stem=projected.filter(p=>p.t<max-unit*.019);
      const spread=(a:typeof projected)=>a.length?Math.max(...a.map(p=>p.s))-Math.min(...a.map(p=>p.s)):0;
      if(length>source.radius+unit*.020&&end.length>=8&&stem.length>=4&&spread(end)>unit*.020&&spread(end)>spread(stem)*1.45){
        const to=canonical({x:end.reduce((sum,p)=>sum+p.p.x,0)/end.length,y:end.reduce((sum,p)=>sum+p.p.y,0)/end.length});
        const bar=end.reduce((best,item)=>distance(item.p,far)<distance(best.p,far)?item:best).p;
        const points=[source.player,...sampleStroke(followStroke(trace,bar,origin)).map(canonical),to];
        actions.push({action:"screen",from:source.player,to,points,fromPlayer:source.player.key,confidence:.86,source:"Écran : barre perpendiculaire au tracé"});
        used.add(trace);
      }
    }
  }
  const topLeft=canonical({x:x0,y:y0}),bottomRight=canonical({x:x1,y:y1});
  const toImage=({x,y}:AiPoint)=>({
    x:x0+(x-topLeft.x)*unit/(bottomRight.x-topLeft.x),
    y:y0+(y-topLeft.y)*(y1-y0)/(bottomRight.y-topLeft.y),
  });
  for(const {trace,path} of outsideRuns){
    const residual=new Uint8Array(ink.length);
    const crossing=new Set<number>();
    for(const {x,y} of path)for(let dx=-3;dx<=3;dx++)for(let dy=-3;dy<=3;dy++){
      if(dx*dx+dy*dy<=9)crossing.add((y+dy)*w+x+dx);
    }
    for(const i of trace.pixels)if(!crossing.has(i))residual[i]=1;
    const branches=components(residual,w,Math.round(unit*.035));
    // Rejoin fragments separated by the crossing or by a narrow gap at a bar.
    const remainder=branches.flatMap(branch=>branch.pixels);
    const joins:{i:number;j:number;from:AiPoint;to:AiPoint;pixels:number[]}[]=[];
    const pointsByBranch=branches.map(branch=>branch.pixels.map(dot));
    for(let i=0;i<branches.length;i++)for(let j=i+1;j<branches.length;j++){
      const a=branches[i],b=branches[j],maxGap=unit*.027;
      if(Math.max(a.x0-b.x1,b.x0-a.x1,a.y0-b.y1,b.y0-a.y1)>maxGap)continue;
      let best:{from:AiPoint;to:AiPoint;gap:number}|undefined;
      for(const from of pointsByBranch[i])for(const to of pointsByBranch[j]){
        const gap=distance(from,to);
        if(gap>maxGap||best&&gap>=best.gap)continue;
        best={from,to,gap};
      }
      if(!best)continue;
      const pixels:number[]=[];
      for(let k=1;k<best.gap;k++){
        const t=k/best.gap;
        pixels.push(Math.round(best.from.y+(best.to.y-best.from.y)*t)*w+Math.round(best.from.x+(best.to.x-best.from.x)*t));
      }
      remainder.push(...pixels);
      joins.push({i,j,from:best.from,to:best.to,pixels});

    }
    const branch={...trace,pixels:remainder};
    const player=owner(branch);
    if(!player||outside.includes(player))continue;
    const stops=branch.pixels.map(dot).filter(point=>distance(point,player.center)>unit*.13)
      .sort((a,b)=>distance(b,player.center)-distance(a,player.center));
    const entries=branch.pixels.map(dot).filter(point=>distance(point,player.center)<player.radius+unit*.015)
      .filter((point,index,all)=>!all.slice(0,index).some(other=>distance(point,other)<unit*.009));
    const matches=stops.slice(0,24).flatMap(end=>entries.flatMap(entry=>{
      const route=[...followStroke(branch,end,entry),end];
      if(route.length<unit*.12||distance(route[0],entry)>2)return [];
      const first=screenBreak(route,branch), last=screenBreak(route,branch,true);
      if(first<0||last<=first||distance(route[first],route[last])<unit*.055)return [];
      return [{route,first,last}];
    }));
    const match=matches[0];
    if(!match)continue;
    const {route,first,last}=match;
    const firstStop=route[first],lastStop=route[last],from=player.player,to=canonical(lastStop);
    const goalBranch=branches.findIndex(part=>part.pixels.includes(lastStop.y*w+lastStop.x));
    const startBranch=branches.findIndex(part=>entries.some(entry=>part.pixels.includes(entry.y*w+entry.x)));
    const refinements=joins.flatMap(join=>{
      const reversed=join.j===startBranch;
      if(!reversed&&join.i!==startBranch)return [];
      const entry=reversed?join.to:join.from;
      const next=reversed?join.from:join.to;
      const branchIndex=reversed?join.i:join.j;
      if(branchIndex===goalBranch||goalBranch<0||distance(entry,firstStop)>unit*.055
        ||distance(entry,next)>unit*.013)return [];
      const continuation=joins.find(j=>(j.i===branchIndex&&j.j===goalBranch)||(j.j===branchIndex&&j.i===goalBranch));
      if(!continuation)return [];
      const start=branches[startBranch];
      const approach=entries.map(point=>[...followStroke(start,entry,point),entry])
        .filter(path=>path.length>unit*.06&&distance(path[0],player.center)<player.radius+unit*.018)
        .sort((a,b)=>a.length-b.length)[0];
      if(!approach)return [];
      const bar=screenBreak(approach,start,true);
      if(bar<0)return [];
      const tail={...trace,pixels:[...branches[branchIndex].pixels,...branches[goalBranch].pixels,...continuation.pixels]};
      const loop=followStroke(tail,lastStop,next);
      if(!loop.length||distance(loop[0],next)>2)return [];
      return [{stop:approach[bar],approach:approach.slice(0,bar),loop}];
    });
    if(refinements.length!==1)continue;
    const refined=refinements[0];
    const mid=canonical(refined.stop);
    const cut=actions.find(action=>action.action==="cut"&&action.fromPlayer===from.key
      &&distance(action.from??from,from)<.055);
    const falseScreen=cut&&actions.find(action=>action.action==="screen"&&action.fromPlayer===from.key
      &&distance(action.to,cut.from??from)<.012&&distance(action.to,from)<.036);
    if(!cut||!falseScreen)continue;
    const index=actions.indexOf(falseScreen);
    actions.splice(index,1,
      {action:"screen",from,to:mid,fromPlayer:from.key,points:[from,...sampleStroke(refined.approach).map(canonical),mid],
        confidence:.78,source:"Premier écran isolé au croisement"},
      {action:"screen",from:mid,to,fromPlayer:from.key,points:[mid,...sampleStroke(refined.loop).map(canonical),to],
        confidence:.78,source:"Deuxième écran isolé au croisement"});
    cut.from=to;
    // The return shaft may disappear under the player's printed ring.
    // Keep the ink on both sides instead of drawing a chord to the tip.
    const returnPath=followStroke(branch,route[last],player.center).reverse();
    const continuation=cut.points?.slice(1)??[];
    const lower=returnPath.length>unit*.09?sampleStroke(returnPath).map(canonical):[];
    cut.points=[to,...lower,...continuation];
  }
  for(const nextScreen of actions.filter(action=>action.action==="screen"&&!action.fromPlayer&&action.from)){
    const entry=toImage(nextScreen.from!);
    const candidates=traces.flatMap(trace=>{
      const near=trace.pixels.map(dot).filter(point=>distance(point,entry)<unit*.035);
      if(!near.length||trace.pixels.some(i=>distance(dot(i),toImage(nextScreen.to))<unit*.024))return [];
      const end=near.reduce((best,point)=>distance(point,entry)<distance(best,entry)?point:best);
      return roster.flatMap(item=>{
        const path=[...followStroke(trace,end,item.center),end];
        if(path.length<unit*.075||distance(path[0],item.center)>item.radius+unit*.018)return [];
        const bar=screenBreak(path,trace,true);
        if(bar<0||distance(path[bar],entry)>unit*.038)return [];
        const start=path[0],stop=path[bar],length=distance(start,stop);
        if(length<unit*.07||path.slice(0,bar).some(point=>
          Math.abs((point.y-start.y)*(stop.x-start.x)-(point.x-start.x)*(stop.y-start.y))/length>unit*.03))return [];
        return [{item,stop,path:path.slice(0,bar)}];
      });
    });
    if(candidates.length!==1)continue;
    const {item,stop,path}=candidates[0];
    const from=item.player,to=canonical(stop);
    if(!actions.some(action=>action.action==="screen"&&action.fromPlayer===from.key&&distance(action.to,to)<.025)){
      actions.splice(actions.indexOf(nextScreen),0,{action:"screen",from,to,fromPlayer:from.key,
        points:[from,...sampleStroke(path).map(canonical),to],confidence:.77,source:"Premier écran retrouvé avant la barre"});
    }
    nextScreen.from=to;
    nextScreen.fromPlayer=from.key;
    if(nextScreen.points?.length)nextScreen.points=[to,...nextScreen.points.slice(1)];
    nextScreen.confidence=.77;
  }
  // A short hooked screen can end just before a visible arrow shaft.
  for(const cut of actions.filter(action=>action.action==="cut"&&action.fromPlayer&&action.points?.length)){
    const player=roster.find(item=>item.player.key===cut.fromPlayer);
    if(!player||distance(cut.from??player.player,player.player)>.008)continue;
    const entry=toImage(cut.points![1]);
    const options=traces.filter(trace=>!used.has(trace)&&traceBounds(trace)<unit*.12&&traceBounds(trace)>unit*.06)
      .flatMap(trace=>{
        const ends=trace.pixels.map(dot).filter(point=>distance(point,entry)<unit*.035)
          .sort((a,b)=>distance(a,entry)-distance(b,entry));
        for(const end of ends.slice(0,10)){
          const path=[...followStroke(trace,end,player.center),end];
          if(path.length<unit*.045||distance(path[0],player.center)>player.radius+unit*.015)continue;
          const bar=screenBreak(path,trace,true);
          if(bar>=0&&distance(path[bar],entry)<unit*.032)return [{trace,path:path.slice(0,bar),stop:path[bar]}];
        }
        return [];
      });
    if(options.length!==1)continue;
    const {trace,path,stop}=options[0];
    const from=player.player,to=canonical(stop);
    actions.splice(actions.indexOf(cut),0,{action:"screen",from,to,fromPlayer:from.key,
      points:[from,...sampleStroke(path).map(canonical),to],confidence:.78,source:"Écran court retrouvé avant le déplacement"});
    cut.from=to;
    cut.points=[to,...cut.points!.slice(1)];
    used.add(trace);
  }
  for(const screen of actions.filter(action=>action.action==="screen"&&action.fromPlayer&&action.points?.length)){
    const player=roster.find(item=>item.player.key===screen.fromPlayer);
    if(!player||distance(screen.from??player.player,player.player)>.008)continue;
    const entry=screen.points![1];
    const previous=actions.filter(action=>action!==screen&&action.action==="screen"&&action.fromPlayer===screen.fromPlayer
      &&distance(action.to,entry)<.021&&distance(action.to,entry)+.024<distance(player.player,entry));
    if(previous.length!==1)continue;
    screen.from=previous[0].to;
    screen.points=[screen.from,...screen.points!.slice(1)];
    if(actions.indexOf(screen)<actions.indexOf(previous[0])){
      actions.splice(actions.indexOf(screen),1);
      actions.splice(actions.indexOf(previous[0])+1,0,screen);
    }
  }
  const dribbleEnds=new Map<string,AiPoint>();
  for(const source of roster.filter(item=>item.player.hasBall)){
    const origin=source.center;
    const ball=balls.find(item=>distance(item,origin)<source.radius*2);
    if(!ball)continue;
    const detected=actions.find(action=>action.action==="dribble"&&action.fromPlayer===source.player.key);
    if(detected){
      dribbleEnds.set(source.player.key,toImage(detected.to));
      continue;
    }
    const trace=traces.find(blob=>!used.has(blob)&&traceBounds(blob)>unit*.075&&traceBounds(blob)<unit*.16
      &&blob.pixels.some(i=>distance(dot(i),ball)<Math.max(width(ball),height(ball))*.8)
      && head(blob,ball,unit*.045).peak>=7);
    if(!trace)continue;
    const end=trace.pixels.map(dot).reduce((best,p)=>distance(p,ball)>distance(best,ball)?p:best,ball);
    dribbleEnds.set(source.player.key,end);
    used.add(trace);
    const to=canonical(end);
    const shaft=followStroke(trace,end,ball);
    if(!isZigzag(shaft,unit)){
      dribbleEnds.delete(source.player.key);used.delete(trace);continue;
    }
    const points=[source.player,...sampleStroke(shaft).map(canonical),to];
    actions.push({action:"dribble",from:source.player,to,points,fromPlayer:source.player.key,
      confidence:.8,geometry:"traced",source:"Trajet court dans le prolongement du ballon"});
  }
  const short=traces.filter(b=>!used.has(b)&&traceBounds(b)<unit*.125);
  const passCandidates=(source:typeof roster[number],origin:AiPoint,afterCatch=false)=>
    short.filter(b=>b.pixels.length>unit*(afterCatch?.035:.085)&&head(b).peak>=(afterCatch?7:5)).flatMap(blob=>{
      const end=blob.pixels.map(dot).reduce((best,p)=>distance(p,origin)>distance(best,origin)?p:best,blob);
      const length=distance(end,origin);
      if(length<unit*.16)return [];
      const ux=(end.x-origin.x)/length,uy=(end.y-origin.y)/length;
      const dashes=short.filter(b=>b!==blob&&b.pixels.length<Math.max(16,blob.pixels.length*.65)).map(b=>{
        const dx=b.x-origin.x,dy=b.y-origin.y;
        return {t:dx*ux+dy*uy,cross:Math.abs(dy*ux-dx*uy)};
      }).filter(b=>b.t>(afterCatch?unit*.012:source.radius*.65)&&b.t<length-unit*.017&&b.cross<unit*.014).sort((a,b)=>a.t-b.t);
      if(dashes.length<4||length-dashes.at(-1)!.t>unit*.09)return [];
      const detachedStart=dashes[0].t>source.radius+unit*.055;
      // A crossing at the end of a dribble can hide the first dashes.
      // Require a longer, regularly spaced series before suggesting a pass.
      if(detachedStart&&(afterCatch||!dribbleEnds.has(source.player.key)||dashes.length<7||dashes[0].t>unit*.145))return [];
      const gaps=dashes.slice(1).filter((b,i)=>b.t-dashes[i].t>unit*.014&&b.t-dashes[i].t<unit*.064);
      return gaps.length>=3&&gaps.length>=(dashes.length-1)*.75?[{
        end,score:gaps.length,detachedStart,
        receiver:roster.find(item=>item!==source&&distance(item.center,end)<item.radius+unit*.045),
      }]:[];
    }).sort((a,b)=>Number(a.detachedStart)-Number(b.detachedStart)||b.score-a.score);
  for(const source of roster){
    const origin=dribbleEnds.get(source.player.key) ?? source.center;
    let candidates=passCandidates(source,origin);
    if(!candidates.length&&source.player.hasBall&&outside.includes(source)){
      const offset=source.radius*.65;
      const axis=source.center.y<y0?"x":"y";
      candidates=[-offset,offset].flatMap(shift=>passCandidates(source,{...origin,[axis]:origin[axis]+shift}))
        .sort((a,b)=>b.score-a.score);
    }
    const accepted: AiPoint[]=[];
    let primary: AiDiagramAction | undefined;
    for (const candidate of candidates) {
      if (accepted.some(end=>distance(end,candidate.end)<unit*.055)) continue;
      accepted.push(candidate.end);
      const pass:AiDiagramAction={action:"pass",from:canonical(origin),to:canonical(candidate.end),fromPlayer:source.player.key,
        toPlayer:candidate.receiver?.player.key,confidence:candidate.detachedStart?.47:.85,
        source:candidate.detachedStart?"Passe en pointillés : départ partiellement masqué":"Passe : pointillés alignés et pointe de flèche"};
      if(!candidate.detachedStart)primary??=pass;
      if(candidate.detachedStart&&primary&&!primary.continuationChoice){
        const group=`pass-${source.player.key}`;
        primary.continuationChoice={group,alternate:false};
        pass.continuationChoice={group,alternate:true};
      }
      actions.push(pass);
    }
  }
  for(const trace of traces.filter(b=>!used.has(b)&&traceBounds(b)>unit*.043&&b.pixels.length>unit*.062)){
    const {p:seed}=head(trace);
    const first=followStroke(trace,seed)[0];
    if(!first)continue;
    const second=followStroke(trace,first)[0];
    if(!second)continue;
    const ends=[first,second].map(point=>{
      const rosterMatch=roster.map(item=>({item,gap:distance(point,item.center)-item.radius}))
        .sort((a,b)=>a.gap-b.gap);
      return {point,match:rosterMatch[0]};
    }).sort((a,b)=>(a.match?.gap??Infinity)-(b.match?.gap??Infinity));
    const [start,end]=ends;
    const source=start.match?.gap<unit*.058 ? start.match.item : undefined;
    if(distance(start.point,end.point)<unit*.065)continue;
    const shaft=followStroke(trace,end.point,start.point);
    if(shaft.length<5)continue;
    // Classify the traced ink before sampling: the reduced path can lose
    // the small alternating turns, especially on short dribbles.
    const dribble=isZigzag(shaft,unit);
    const barNearTip=dribble?-1:screenBreak([...shaft,end.point],trace,true);
    const terminalBar=barNearTip>=0;
    const {p:headPoint,peak}=head(trace,start.point,distance(start.point,end.point)*.65);
    if(!terminalBar&&(peak<7||distance(headPoint,end.point)>unit*.07))continue;
    if(!source||(!terminalBar&&!dribble))continue;
    const from=source?.player??canonical(start.point);
    const tip=terminalBar?shaft[barNearTip]:end.point;
    const to=canonical(tip);
    const stroke=sampleStroke(terminalBar?shaft.slice(0,barNearTip):shaft);
    actions.push({action:terminalBar?"screen":"dribble",from,to,points:[from,...stroke.map(canonical),to],
      fromPlayer:source.player.key,confidence:.84,
      source:terminalBar?"Écran : barre perpendiculaire au tracé":"Dribble : oscillations et pointe de flèche"});
    used.add(trace);
  }
  // A detached cut can start at a screen bar instead of a player ring.
  // Recognize it even when the pass is missing or a different pass is chosen.
  for(const trace of traces.filter(blob=>!used.has(blob)&&traceBounds(blob)>unit*.065)){
    const candidates=actions.flatMap((screen,index)=>{
      if(screen.action!=="screen"||!screen.fromPlayer||(screen.confidence??1)<.65)return [];
      const stop=toImage(screen.to);
      const pixels=trace.pixels.map(dot);
      const entry=pixels.reduce((closest,p)=>distance(p,stop)<distance(closest,stop)?p:closest);
      const gap=distance(entry,stop);
      if(gap>unit*.029)return [];
      if(roster.some(item=>distance(item.center,entry)<item.radius+gap+unit*.008))return [];
      const far=pixels.reduce((best,p)=>distance(p,stop)>distance(best,stop)?p:best);
      const length=distance(far,stop);
      if(length<unit*.10)return [];
      const {p:arrow,peak}=head(trace,stop,length*.76);
      if(peak<8||distance(arrow,far)>unit*.025)return [];
      const path=followStroke(trace,arrow,entry);
      if(path.length<length*.62||distance(path[0],entry)>unit*.012||isZigzag(path,unit))return [];
      const to=canonical(far);
      if(actions.some(action=>action.action==="cut"&&distance(action.to,to)<.035))return [];
      return [{screen,index,gap,to,path}];
    }).sort((a,b)=>a.gap-b.gap);
    const match=candidates[0];
    if(!match||(candidates[1]&&candidates[1].gap-match.gap<unit*.014))continue;
    const {screen,index,to,path}=match;
    actions.splice(index+1,0,{action:"cut",from:screen.to,to,fromPlayer:screen.fromPlayer,
      points:[screen.to,...sampleStroke(path).map(canonical),to],confidence:.77,
      source:"Déplacement après écran : trait distinct terminé par une flèche"});
    used.add(trace);
  }
  const linkPassLandings=()=>{
    for(const pass of actions.filter(action=>action.action==="pass"&&!action.toPlayer)){
      const landing=actions.filter(action=>action.action==="cut"&&action.fromPlayer&&action.fromPlayer!==pass.fromPlayer)
        .map(action=>({action,gap:distance(action.to,pass.to)})).sort((a,b)=>a.gap-b.gap);
      if(landing[0]?.gap<(pass.continuationChoice?.alternate?.03:.021)&&(!landing[1]||landing[1].gap-landing[0].gap>.012)){
        pass.toPlayer=landing[0].action.fromPlayer;
      }
    }
  };
  linkPassLandings();
  // A pass can meet a cut at the end of a screen, even if a nearby
  // stationary player was initially selected as the receiver.
  for (const pass of actions.filter(action=>action.action==="pass")) {
    const catchPoint=toImage(pass.to);
    const receiver=roster.find(item=>item.player.key===pass.toPlayer);
    if(receiver&&distance(receiver.center,catchPoint)<unit*.037)continue;
    if(actions.some(cut=>cut.action==="cut"&&cut.fromPlayer===pass.toPlayer&&distance(cut.to,pass.to)<.022))continue;
    const continuations=actions.filter(action=>action.action==="screen"&&action.fromPlayer&&action.fromPlayer!==pass.fromPlayer).flatMap(screen=>{
      const start=toImage(screen.to);
      const dx=catchPoint.x-start.x,dy=catchPoint.y-start.y,length=Math.hypot(dx,dy);
      if(length<unit*.075||length>unit*.29)return [];
      const corridor=new Uint8Array(ink.length);
      const margin=unit*.027;
      // The arrowhead can touch the pass and join its component. Isolate
      // the shaft running from the screen toward the receiving point.
      for(let y=Math.max(y0,Math.floor(Math.min(start.y,catchPoint.y)-margin));y<=Math.min(y1,Math.ceil(Math.max(start.y,catchPoint.y)+margin));y++)
        for(let x=Math.max(x0,Math.floor(Math.min(start.x,catchPoint.x)-margin));x<=Math.min(x1,Math.ceil(Math.max(start.x,catchPoint.x)+margin));x++){
          const i=y*w+x;
          const along=((x-start.x)*dx+(y-start.y)*dy)/length;
          const across=((y-start.y)*dx-(x-start.x)*dy)/length;
          if(ink[i]&&along>=-margin&&along<=length+margin&&Math.abs(across)<=margin)corridor[i]=1;
        }
      const originals=traces.filter(blob=>!used.has(blob)&&traceBounds(blob)>length*.55&&traceBounds(blob)<length*1.45);
      const isolated=components(corridor,w,Math.round(length*.5));
      return [...originals,...isolated]
        .flatMap(blob=>{
          const pixels=blob.pixels.map(dot);
          const entry=pixels.reduce((best,p)=>distance(p,start)<distance(best,start)?p:best);
          const tip=pixels.reduce((best,p)=>distance(p,catchPoint)<distance(best,catchPoint)?p:best);
          if(distance(entry,start)>unit*.045||distance(tip,catchPoint)>unit*.026
            ||distance(entry,tip)<length*.55||head(blob,start,length*.48).peak<7)return [];
          const bins=Array.from({length:5},()=>({x:0,y:0,count:0}));
          for(const p of pixels){
            const t=((p.x-start.x)*dx+(p.y-start.y)*dy)/(length*length);
            if(t<.12||t>.88)continue;
            const bin=bins[Math.floor(t*bins.length)];
            bin.x+=p.x;bin.y+=p.y;bin.count++;
          }
          const curve=bins.filter(bin=>bin.count).map(bin=>canonical({x:bin.x/bin.count,y:bin.y/bin.count}));
          if(curve.length<3)return [];
          return [{screen,blob,curve,score:distance(entry,start)+distance(tip,catchPoint)}];
        });
    }).sort((a,b)=>a.score-b.score);
    const match=continuations[0];
    const competitor=continuations.find(candidate=>candidate.screen!==match?.screen);
    if(!match||(competitor&&competitor.score-match.score<unit*.015))continue;
    const existing=actions.find(action=>action.action==="cut"&&action.from&&(
      (distance(action.from,match.screen.to)<.035&&distance(action.to,pass.to)<.035)
      ||((action.confidence??1)<.5&&distance(action.to,match.screen.to)<.035&&distance(action.from,pass.to)<.035)
    ));
    if(existing&&(existing.confidence??1)>=.65&&existing.fromPlayer!==match.screen.fromPlayer)continue;
    if(existing)actions.splice(actions.indexOf(existing),1);
    used.add(match.blob);
    const cut:AiDiagramAction={action:"cut",from:match.screen.to,to:pass.to,
      points:[match.screen.to,...match.curve,pass.to],fromPlayer:match.screen.fromPlayer,
      confidence:.79,source:"Coupe après écran : trait continu jusqu’au point de réception"};
    pass.toPlayer=cut.fromPlayer;
    // The receiver first needs to get to the end of the cut, and the
    // passer needs the ball if a feed to that player was detected.
    actions.splice(actions.indexOf(pass),1);
    const feed=actions.find(action=>action.action==="pass"&&action.toPlayer===pass.fromPlayer);
    const after=Math.max(actions.indexOf(match.screen),feed?actions.indexOf(feed):-1);
    actions.splice(after+1,0,cut,pass);
  }
  // Surface a visible arrow even when neither end matches a known player.
  // Keep the proposal editable and require confirmation before conversion.
  for(const trace of traces.filter(blob=>!used.has(blob)&&traceBounds(blob)>unit*.075)){
    const seed=dot(trace.pixels[0]);
    const first=followStroke(trace,seed,undefined,true)[0];
    const last=first&&followStroke(trace,first,undefined,true)[0];
    if(!first||!last||distance(first,last)<unit*.072)continue;
    const ends=[{start:first,end:last},{start:last,end:first}].map(({start,end})=>{
      const cap={...trace,pixels:trace.pixels.filter(i=>distance(dot(i),end)<unit*.023)};
      return {start,end,peak:head(cap).peak};
    }).sort((a,b)=>b.peak-a.peak);
    const [{start,end,peak},other]=ends;
    if(peak<8||peak-other.peak<2)continue;
    const path=followStroke(trace,end,start);
    if(path.length<unit*.055)continue;
    if(roster.some(item=>[...path,end].every(point=>distance(point,item.center)<item.radius+unit*.02)))continue;
    const from=canonical(start),to=canonical(end);
    const alreadyRead=actions.some(action=>action.from&&(
      (distance(action.from,from)<.045&&distance(action.to,to)<.035)
      ||(distance(action.to,from)<.035&&distance(action.from,to)<.045)
    ));
    if(alreadyRead)continue;
    const action=isZigzag(path,unit)?"dribble":"cut";
    actions.push({action,from,to,points:[from,...sampleStroke(path).map(canonical),to],
      confidence:.47,source:"Flèche retrouvée : type et départ à confirmer"});
    used.add(trace);
  }
  // A small gap after a screen can leave the next arrow without a player.
  // Keep the screen and suggest the visible continuation independently.
  for(const cut of actions.filter(action=>action.action==="cut"&&!action.fromPlayer&&action.from)){
    const start=cut.from!;
    const screens=actions.filter(action=>action.action==="screen"&&action.fromPlayer)
      .map(screen=>({screen,gap:distance(screen.to,start)})).sort((a,b)=>a.gap-b.gap);
    const closest=screens[0];
    if(!closest||closest.gap>.035||(screens[1]&&screens[1].gap-closest.gap<.016))continue;
    const {screen}=closest;
    cut.from=screen.to;
    cut.fromPlayer=screen.fromPlayer;
    const stop=toImage(screen.to), tip=toImage(cut.to);
    const length=distance(stop,tip);
    // A long continuous shaft with a head at the far end distinguishes
    // a departure from the bar from an unrelated line passing nearby.
    const supported=length>unit*.10&&traces.some(trace=>{
      const nearTip=trace.pixels.filter(i=>distance(dot(i),tip)<unit*.025);
      if(head({...trace,pixels:nearTip}).peak<8)return false;
      const route=followStroke(trace,tip,stop);
      return route.length>length*.65&&distance(route[0],stop)<unit*.022;
    });
    const confirmed=supported&&closest.gap<.021&&(screen.confidence??1)>=.65;
    if(confirmed)cut.confidence=.77;
    cut.source=confirmed?"Déplacement après écran : départ et pointe retrouvés":"Déplacement proposé après l’écran : à confirmer";
    if(cut.points?.length)cut.points=[screen.to,...cut.points.slice(1)];
    if(actions.indexOf(cut)<actions.indexOf(screen)){
      actions.splice(actions.indexOf(cut),1);
      actions.splice(actions.indexOf(screen)+1,0,cut);
    }
  }
  // A player's initial movement must not move the starting point of a
  // detected dribble from the original ball position.
  for (const dribble of actions.filter(action=>action.action==="dribble")) {
    const index=actions.indexOf(dribble);
    const priorCut=actions.slice(0,index).find(action=>action.action==="cut"&&action.fromPlayer===dribble.fromPlayer
      &&action.from&&dribble.from&&distance(action.from,dribble.from)<.018);
    if(priorCut){
      actions.splice(actions.indexOf(priorCut),1);
      actions.push(priorCut);
    }
  }
  linkPassLandings();
  for(const feed of actions.filter(action=>action.action==="pass"&&action.toPlayer&&!action.continuationChoice)){
    const passer=roster.find(item=>item.player.key===feed.toPlayer);
    if(!passer||distance(passer.player,feed.to)<.045)continue;
    const arrival=actions.find(action=>action.action==="cut"&&action.fromPlayer===feed.toPlayer&&distance(action.to,feed.to)<.025);
    if(!arrival)continue;
    const relays=passCandidates(passer,toImage(feed.to),true).flatMap(candidate=>{
      const end=canonical(candidate.end);
      if(actions.some(action=>action.action==="pass"&&distance(action.to,end)<.035))return [];
      const receivers=actions.filter(action=>action.action==="cut"&&action.fromPlayer
        &&action.fromPlayer!==feed.fromPlayer&&action.fromPlayer!==feed.toPlayer&&distance(action.to,end)<.041);
      return receivers.length===1?[{end,receiver:receivers[0]}]:[];
    });
    if(relays.length!==1)continue;
    const {end,receiver}=relays[0];
    const after=Math.max(actions.indexOf(feed),actions.indexOf(receiver));
    actions.splice(after+1,0,{action:"pass",from:feed.to,to:end,fromPlayer:feed.toPlayer,
      toPlayer:receiver.fromPlayer,confidence:.78,source:"Passe relayée depuis le point de réception"});
  }
  for(const pass of actions.filter(action=>action.action==="pass"&&action.fromPlayer&&action.from&&!action.continuationChoice)){
    const before=actions.indexOf(pass);
    const cut=actions.slice(0,before).find(action=>action.action==="cut"&&action.fromPlayer===pass.fromPlayer
      &&action.from&&distance(action.from,pass.from!)<.02);
    if(!cut||actions.some(action=>action.action==="pass"&&action.toPlayer===cut.fromPlayer&&distance(action.to,cut.to)<.03))continue;
    actions.splice(actions.indexOf(cut),1);
    actions.splice(actions.indexOf(pass)+1,0,cut);
  }
  for(const alternative of actions.filter(action=>action.action==="pass"&&action.continuationChoice?.alternate)){
    const primary=actions.find(action=>action.continuationChoice?.group===alternative.continuationChoice?.group
      &&!action.continuationChoice?.alternate);
    if(!primary)continue;
    const arrival=actions.findLast(action=>action.action==="cut"&&action.fromPlayer===alternative.toPlayer
      &&distance(action.to,alternative.to)<.03);
    if(!arrival||actions.indexOf(arrival)<actions.indexOf(primary))continue;
    actions.splice(actions.indexOf(alternative),1);
    actions.splice(actions.indexOf(primary),1);
    actions.splice(actions.indexOf(arrival)+1,0,primary,alternative);
  }
  // A visible pass to the start of a dribble supplies possession there.
  for(const dribble of actions.filter(action=>action.action==="dribble"&&action.fromPlayer&&action.from)){
    const index=actions.indexOf(dribble);
    const feeds=actions.filter(action=>action.action==="pass"&&!action.continuationChoice
      &&action.toPlayer===dribble.fromPlayer&&distance(action.to,dribble.from!)<.035);
    if(feeds.length!==1||actions.indexOf(feeds[0])<index)continue;
    actions.splice(index,1);
    actions.splice(actions.indexOf(feeds[0])+1,0,dribble);
  }
  const markers=roster.map(item=>({key:item.player.key,center:item.center,radius:item.radius}));
  const graph=readDigitalStrokeGraph(ink,w,h,unit,markers);
  const verified=auditLocalInk(ink,w,h,unit,markers,actions,toImage,canonical);
  const recovered=recoverArrivalPasses(ink,w,h,unit,markers,reconcileDigitalRoutes(verified.actions,graph,unit,toImage,canonical),toImage,canonical);
  const complete=orderDigitalActions(blueKey?recovered:consolidateBurgundyActions(recovered,unit,toImage),unit,toImage);
  // Count reconstructed terminals separately, even when two arrows meet.
  const terminals=complete.filter(action=>["cut","screen","dribble","pass"].includes(action.action)).map((action,index)=>{
    const id=`digital-${index+1}`;
    action.terminalId=id;
    return {...action.to,id,kind:(action.action==="screen"?"bar":"arrow") as "bar"|"arrow",
      confidence:action.confidence??.5,strokeStyle:(action.action==="pass"?"dashed":action.action==="dribble"?"wave":"solid") as "dashed"|"wave"|"solid",
      styleConfidence:action.confidence??.5};
  });
  const remaining=(verified.scanAudit?.terminals??[]).filter(terminal=>!terminals.some(other=>
    other.kind===terminal.kind&&distance(toImage(other),toImage(terminal))<unit*.035));
  const scanAudit=verified.scanAudit?{...verified.scanAudit,terminals:[...terminals,...remaining]}:undefined;
  return {canvas,play,players:roster.map(item=>item.player),objects,actions:complete,scanAudit};
}
