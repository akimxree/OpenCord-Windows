// Strict container/dimension gate BEFORE invoking the browser image decoder.
// The host has an independent native gate. Animated formats are not accepted.
const MAX_EDGE=4096,MAX_PIXELS=16_777_216,MAX_BYTES=8*1024*1024;
export function protectedPhotoDimensions(b:Uint8Array,mime:string):[number,number]{
  const bad=()=>{throw Error('Unsupported or oversized protected photograph.');};
  if(b.length<12||b.length>MAX_BYTES)bad();const d=new DataView(b.buffer,b.byteOffset,b.byteLength);
  const ascii=(i:number,n:number)=>String.fromCharCode(...b.subarray(i,i+n));
  const le24=(i:number)=>b[i]+256*b[i+1]+65536*b[i+2];
  let w=0,h=0;
  if(mime==='image/png'){
    if(ascii(0,8)!=='\x89PNG\r\n\x1a\n')bad();let i=8,first=true,end=false,idat=false;
    while(i+12<=b.length){const n=d.getUint32(i),t=ascii(i+4,4);if(n>b.length-i-12)bad();
      if(first){if(t!=='IHDR'||n!==13)bad();w=d.getUint32(i+8);h=d.getUint32(i+12);first=false;}
      else if(t==='IHDR'||['acTL','fcTL','fdAT'].includes(t))bad();
      if(t==='IDAT')idat=true;
      i+=12+n;if(t==='IEND'){if(n!==0||i!==b.length||!idat)bad();end=true;break;}}
    if(!end)bad();
  }else if(mime==='image/jpeg'){
    if(b[0]!==255||b[1]!==216||b[b.length-2]!==255||b[b.length-1]!==217)bad();let i=2,found=false,sos=false;
    while(i<b.length){if(b[i++]!==255)bad();while(i<b.length&&b[i]===255)i++;const m=b[i++];if(m===0||m===216||m===217||(m>=208&&m<=215)||i+2>b.length)bad();const n=d.getUint16(i);if(n<2||n>b.length-i)bad();
      if(m===218){if(!found)bad();sos=true;break;}
      if(m>=192&&m<=207&&![196,200,204].includes(m)){if(found||![192,193,194].includes(m)||n<8)bad();h=d.getUint16(i+3);w=d.getUint16(i+5);found=true;}
      i+=n;}
    if(!sos)bad();
  }else if(mime==='image/webp'){
    if(ascii(0,4)!=='RIFF'||ascii(8,4)!=='WEBP'||d.getUint32(4,true)!==b.length-8)bad();let i=12,canvas:[number,number]|null=null;
    while(i+8<=b.length){const t=ascii(i,4),n=d.getUint32(i+4,true),o=i+8;if(n>b.length-o||n+(n&1)>b.length-o)bad();
      if(t==='VP8X'){if(i!==12||n!==10||(b[o]&2))bad();canvas=[le24(o+4)+1,le24(o+7)+1];}
      else if(t==='ANIM'||t==='ANMF')bad();
      else if(t==='VP8 '){if(w||h||n<10||(b[o]&1)||ascii(o+3,3)!=='\x9d\x01\x2a')bad();w=d.getUint16(o+6,true)&0x3fff;h=d.getUint16(o+8,true)&0x3fff;}
      else if(t==='VP8L'){if(w||h||n<5||b[o]!==0x2f)bad();const v=d.getUint32(o+1,true);if(v>>>29)bad();w=(v&0x3fff)+1;h=((v>>>14)&0x3fff)+1;}
      i=o+n+(n&1);
    }if(i!==b.length||canvas&&(canvas[0]!==w||canvas[1]!==h))bad();
  }else bad();
  if(!w||!h||w>MAX_EDGE||h>MAX_EDGE||w*h>MAX_PIXELS)bad();return [w,h];
}
export async function validateProtectedPhoto(blob:Blob):Promise<void>{
  const bytes=new Uint8Array(await blob.arrayBuffer());let dims:[number,number];try{dims=protectedPhotoDimensions(bytes,blob.type);}finally{bytes.fill(0);}
  const bitmap=await createImageBitmap(blob,{imageOrientation:'none'});try{if(bitmap.width!==dims[0]||bitmap.height!==dims[1])throw Error('Protected photograph dimensions mismatch.');}finally{bitmap.close();}
}
